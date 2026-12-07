use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use tauri::Manager;

use crate::db::{
    DbState, LitDirState, database_path, init_db, load_config, open_db, resolve_database_dir,
    save_config, DB_FILENAME,
};
use crate::ModalOpen;

// ---------------- 文献区目录（存储位置配置） ----------------

/// 文献区目录信息（供前端展示/判断是否已配置）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirInfo {
    /// 是否已由用户设定文献区目录
    pub configured: bool,
    /// 当前文献区根目录绝对路径
    pub dir: String,
    /// 数据库文件绝对路径
    pub db_path: String,
    /// 合并导入时新增的文献数（其它命令为 None）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_new: Option<usize>,
    /// 合并导入时因已存在而跳过的文献数（其它命令为 None）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_skipped: Option<usize>,
    /// 合并导入时从回收站恢复的文献数（其它命令为 None）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_restored: Option<usize>,
}

/// 将绝对路径解析为规范化字符串路径
fn normalized_path_str(path: &Path) -> String {
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string()
}

/// 迁移数据库文件（连同 WAL/SHM 附属文件）到新目录
fn move_db_files(from_dir: &Path, to_dir: &Path) -> std::io::Result<()> {
    if from_dir == to_dir {
        return Ok(());
    }
    std::fs::create_dir_all(to_dir)?;
    let mut moved_any = false;
    for suffix in ["", "-wal", "-shm"] {
        let src = from_dir.join(format!("{DB_FILENAME}{suffix}"));
        if src.exists() {
            let dst = to_dir.join(format!("{DB_FILENAME}{suffix}"));
            std::fs::rename(&src, &dst)?;
            moved_any = true;
        }
    }
    // 旧目录虽为空但保留（不删除），避免误删用户目录
    let _ = moved_any;
    Ok(())
}

/// 获取当前文献区目录信息
#[tauri::command]
pub fn get_literature_dir(
    lit_state: tauri::State<'_, LitDirState>,
    app: tauri::AppHandle,
) -> Result<DirInfo, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = load_config(&app_dir);

    // 优先读取内存中的当前目录（比 config 更即时）；否则回退 config / 应用数据目录
    let dir = lit_state
        .0
        .lock()
        .unwrap()
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| resolve_database_dir(&app_dir, &cfg));

    let db = database_path(&dir);
    Ok(DirInfo {
        configured: cfg.literature_dir.is_some(),
        dir: normalized_path_str(&dir),
        db_path: normalized_path_str(&db),
        imported_new: None,
        imported_skipped: None,
        imported_restored: None,
    })
}

/// 设定文献区目录：迁移数据库到新位置、写配置、重开连接
#[tauri::command]
pub fn set_literature_dir(
    new_dir: String,
    db_state: tauri::State<'_, DbState>,
    lit_state: tauri::State<'_, LitDirState>,
    app: tauri::AppHandle,
) -> Result<DirInfo, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = load_config(&app_dir);
    let old_dir = lit_state
        .0
        .lock()
        .unwrap()
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| resolve_database_dir(&app_dir, &cfg));

    let new_dir_path = PathBuf::from(new_dir.trim());
    if new_dir_path.as_os_str().is_empty() {
        return Err("文献区目录不能为空".into());
    }
    std::fs::create_dir_all(&new_dir_path).map_err(|e| format!("无法创建文献区目录：{e}"))?;
    let new_dir_path = new_dir_path
        .canonicalize()
        .unwrap_or(new_dir_path);

    // 1) 关闭旧连接（迁移文件需先释放文件句柄，含 WAL 锁）
    let mut guard = db_state.0.lock().unwrap();
    drop(guard.take());

    // 2) 迁移数据库文件（若旧目录已有数据且与新目录不同）
    let old_dir_norm = old_dir.canonicalize().unwrap_or(old_dir);
    if old_dir_norm != new_dir_path {
        move_db_files(&old_dir_norm, &new_dir_path).map_err(|e| format!("迁移数据库失败：{e}"))?;
    }

    // 3) 打开新连接并初始化
    let db_path = database_path(&new_dir_path);
    let conn = open_db(&db_path).map_err(|e| e.to_string())?;
    init_db(&conn).map_err(|e| e.to_string())?;
    *guard = Some(conn);
    drop(guard);

    // 4) 写配置并更新内存状态（保留已有的 export_format 配置，避免覆盖）
    let new_cfg = crate::db::AppConfig {
        literature_dir: Some(normalized_path_str(&new_dir_path)),
        export_format: cfg.export_format.clone(),
    };
    save_config(&app_dir, &new_cfg).map_err(|e| format!("保存配置失败：{e}"))?;
    *lit_state
        .0
        .lock()
        .unwrap() = Some(normalized_path_str(&new_dir_path));

    Ok(DirInfo {
        configured: true,
        dir: normalized_path_str(&new_dir_path),
        db_path: normalized_path_str(&db_path),
        imported_new: None,
        imported_skipped: None,
        imported_restored: None,
    })
}

/// 获取默认参考文献导出格式（jjyj / sjjj / gb）；未配置返回 "jjyj"（经济研究）。
#[tauri::command]
pub fn get_export_format(app: tauri::AppHandle) -> Result<String, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = load_config(&app_dir);
    Ok(cfg.export_format.unwrap_or_else(|| "jjyj".to_string()))
}

/// 设置默认参考文献导出格式（jjyj / sjjj / gb），写入配置并保留文献区目录。
#[tauri::command]
pub fn set_export_format(
    format: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let f = format.trim();
    if !matches!(f, "jjyj" | "sjjj" | "gb") {
        return Err(format!("不支持的导出格式：{f}（应为 jjyj / sjjj / gb）"));
    }
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = load_config(&app_dir);
    let new_cfg = crate::db::AppConfig {
        literature_dir: cfg.literature_dir.clone(),
        export_format: Some(f.to_string()),
    };
    save_config(&app_dir, &new_cfg).map_err(|e| format!("保存配置失败：{e}"))?;
    Ok(f.to_string())
}

// ---------------- 数据类型 ----------------

#[derive(Debug, Clone, Serialize)]
pub struct Literature {
    pub id: i64,
    #[serde(rename = "标题")]
    pub title: String,
    #[serde(rename = "作者")]
    pub authors: String,
    #[serde(rename = "年份")]
    pub year: Option<i64>,
    #[serde(rename = "来源期刊")]
    pub journal: String,
    #[serde(rename = "DOI链接")]
    pub doi: String,
    #[serde(rename = "摘要")]
    pub abstract_text: String,
    #[serde(rename = "主题")]
    pub theme: String,
    #[serde(rename = "关键词")]
    pub keywords: String,
    #[serde(rename = "状态")]
    pub status: String,
    #[serde(rename = "备注")]
    pub note: String,
    #[serde(rename = "长备注")]
    pub long_note: Option<String>,
    #[serde(rename = "PDF链接")]
    pub pdf_link: Option<String>,
    #[serde(rename = "分组")]
    pub group: Option<String>,
    /// 软删除时间（NULL=正常；非空=在回收站，值为删除时间）
    #[serde(rename = "删除时间")]
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LiteratureInput {
    #[serde(rename = "标题")]
    pub title: String,
    #[serde(rename = "作者")]
    pub authors: Option<String>,
    #[serde(rename = "年份")]
    pub year: Option<i64>,
    #[serde(rename = "来源期刊")]
    pub journal: Option<String>,
    #[serde(rename = "DOI链接")]
    pub doi: Option<String>,
    #[serde(rename = "摘要")]
    pub abstract_text: Option<String>,
    #[serde(rename = "主题")]
    pub theme: Option<String>,
    #[serde(rename = "关键词")]
    pub keywords: Option<String>,
    #[serde(rename = "状态")]
    pub status: Option<String>,
    #[serde(rename = "备注")]
    pub note: Option<String>,
    #[serde(rename = "长备注")]
    pub long_note: Option<String>,
    #[serde(rename = "PDF链接")]
    pub pdf_link: Option<String>,
    #[serde(rename = "分组")]
    pub group: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Group {
    pub id: i64,
    #[serde(rename = "分组名称")]
    pub name: String,
    #[serde(rename = "描述")]
    pub desc: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GroupList {
    pub records: Vec<Group>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DashboardStats {
    #[serde(rename = "文献总数")]
    pub total: i64,
    #[serde(rename = "今日新增")]
    pub today: i64,
    #[serde(rename = "本周新增")]
    pub week: i64,
    #[serde(rename = "分组分布")]
    pub group_dist: std::collections::BTreeMap<String, i64>,
    #[serde(rename = "期刊分布")]
    pub journal_dist: std::collections::BTreeMap<String, i64>,
    #[serde(rename = "作者分布")]
    pub author_dist: std::collections::BTreeMap<String, i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ImportItem {
    #[serde(rename = "标题")]
    pub title: String,
    #[serde(rename = "作者")]
    pub authors: String,
    #[serde(rename = "年份")]
    pub year: Option<i64>,
    #[serde(rename = "来源期刊")]
    pub journal: String,
    #[serde(rename = "摘要")]
    pub abstract_text: String,
    #[serde(rename = "DOI链接")]
    pub doi: String,
    #[serde(rename = "主题")]
    pub theme: Vec<String>,
    #[serde(rename = "关键词")]
    pub keywords: Vec<String>,
    #[serde(rename = "状态")]
    pub status: String,
    #[serde(rename = "备注")]
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub created_count: i64,
    pub failed_count: i64,
    pub failed: Vec<ImportFailure>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportFailure {
    pub title: String,
    pub error: String,
}

// ---------------- 行 → 结构体 ----------------

fn row_to_lit(row: &rusqlite::Row) -> rusqlite::Result<Literature> {
    Ok(Literature {
        id: row.get(0)?,
        title: row.get(1)?,
        authors: row.get(2)?,
        year: row.get(3)?,
        journal: row.get(4)?,
        doi: row.get(5)?,
        abstract_text: row.get(6)?,
        theme: row.get(7)?,
        keywords: row.get(8)?,
        status: row.get(9)?,
        note: row.get(10)?,
        pdf_link: row.get(11)?,
        group: row.get(12)?,
        deleted_at: row.get(13)?,
        long_note: row.get(14)?,
    })
}

const LIT_COLS: &str = "id, 标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 主题, 关键词, 状态, 备注, PDF链接, 分组, deleted_at, 长备注";

fn conn(state: &DbState) -> std::sync::MutexGuard<'_, Option<Connection>> {
    state.0.lock().unwrap()
}

/// 从连接锁的 guard 中取可变连接视图（正常流程下连接已初始化）
fn c_mut<'a>(
    guard: &'a mut std::sync::MutexGuard<'_, Option<Connection>>,
) -> &'a mut Connection {
    guard.as_mut().expect("数据库连接未初始化")
}

// ---------------- 文献 CRUD ----------------

#[tauri::command]
pub fn list_literature(state: tauri::State<'_, DbState>) -> Result<Vec<Literature>, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let sql = format!("SELECT {LIT_COLS} FROM 文献 WHERE deleted_at IS NULL ORDER BY id DESC");
    let mut stmt = c.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], row_to_lit)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn get_literature(id: i64, state: tauri::State<'_, DbState>) -> Result<Literature, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let sql = format!("SELECT {LIT_COLS} FROM 文献 WHERE id = ?1");
    c.query_row(&sql, params![id], row_to_lit)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_literature(
    input: LiteratureInput,
    state: tauri::State<'_, DbState>,
) -> Result<Literature, String> {
    let id = {
        let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
        c.execute(
            r#"INSERT INTO 文献
               (标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 主题, 关键词, 状态, 备注, 长备注, PDF链接, 分组, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, datetime('now','localtime'))"#,
            params![
                input.title,
                input.authors.unwrap_or_default(),
                input.year,
                input.journal.unwrap_or_default(),
                input.doi.unwrap_or_default(),
                input.abstract_text.unwrap_or_default(),
                input.theme.unwrap_or_default(),
                input.keywords.unwrap_or_default(),
                input.status.unwrap_or_else(|| "待拆解".into()),
                input.note.unwrap_or_default(),
                input.long_note.unwrap_or_default(),
                input.pdf_link.unwrap_or_default(),
                input.group.unwrap_or_default(),
            ],
        )
        .map_err(|e| e.to_string())?;
        c.last_insert_rowid()
    };
    get_literature(id, state)
}

#[tauri::command]
pub fn update_literature(
    id: i64,
    input: LiteratureInput,
    state: tauri::State<'_, DbState>,
) -> Result<Literature, String> {
    {
        let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
        c.execute(
            r#"UPDATE 文献 SET
                标题=?1, 作者=?2, 年份=?3, 来源期刊=?4, DOI链接=?5, 摘要=?6,
                主题=?7, 关键词=?8, 状态=?9, 备注=?10, 长备注=?11, PDF链接=?12, 分组=?13
               WHERE id=?14"#,
            params![
                input.title,
                input.authors.unwrap_or_default(),
                input.year,
                input.journal.unwrap_or_default(),
                input.doi.unwrap_or_default(),
                input.abstract_text.unwrap_or_default(),
                input.theme.unwrap_or_default(),
                input.keywords.unwrap_or_default(),
                input.status.unwrap_or_else(|| "待拆解".into()),
                input.note.unwrap_or_default(),
                input.long_note.unwrap_or_default(),
                input.pdf_link.unwrap_or_default(),
                input.group.unwrap_or_default(),
                id,
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    get_literature(id, state)
}

// 仅更新 PDF 绑定字段（本地路径或线上链接）
#[tauri::command]
pub fn update_literature_pdf(
    id: i64,
    link: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute("UPDATE 文献 SET PDF链接=?1 WHERE id=?2", params![link, id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// 仅更新备注/标注字段
#[tauri::command]
pub fn update_literature_note(
    id: i64,
    note: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute("UPDATE 文献 SET 备注=?1 WHERE id=?2", params![note, id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_literature(id: i64, state: tauri::State<'_, DbState>) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    // 软删除：置删除时间，文献移入回收站（保留 7 天），可还原
    c.execute(
        "UPDATE 文献 SET deleted_at = datetime('now') WHERE id=?1 AND deleted_at IS NULL",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 批量软删除文献（事务内执行，保证原子性）。
/// 传入 id 列表，全部移入回收站成功才提交；任一失败则整体回滚。
#[tauri::command]
pub fn delete_literature_batch(
    ids: Vec<i64>,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let tx = c.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare("UPDATE 文献 SET deleted_at = datetime('now') WHERE id=?1 AND deleted_at IS NULL")
            .map_err(|e| e.to_string())?;
        for id in &ids {
            stmt.execute(params![id]).map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------- 回收站（最近 7 天删除的文献，可还原 / 彻底删除） ----------------

/// 列出回收站中的文献（deleted_at 非空；超 7 天的已由 init_db 自动清理）。
/// 按删除时间倒序返回，供「垃圾桶」页面展示。
#[tauri::command]
pub fn list_trash(state: tauri::State<'_, DbState>) -> Result<Vec<Literature>, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let sql = format!(
        "SELECT {LIT_COLS} FROM 文献 WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC"
    );
    let mut stmt = c.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], row_to_lit)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 从回收站还原单篇文献（清空 deleted_at，回到文献库）。
#[tauri::command]
pub fn restore_literature(id: i64, state: tauri::State<'_, DbState>) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute(
        "UPDATE 文献 SET deleted_at = NULL WHERE id=?1 AND deleted_at IS NOT NULL",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 批量还原回收站中的文献。
#[tauri::command]
pub fn restore_literature_batch(
    ids: Vec<i64>,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let tx = c.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare("UPDATE 文献 SET deleted_at = NULL WHERE id=?1 AND deleted_at IS NOT NULL")
            .map_err(|e| e.to_string())?;
        for id in &ids {
            stmt.execute(params![id]).map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// 从回收站彻底删除单篇文献（物理 DELETE，不可恢复）。
#[tauri::command]
pub fn purge_literature(id: i64, state: tauri::State<'_, DbState>) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute("DELETE FROM 文献 WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 批量彻底删除回收站中的文献（物理 DELETE，不可恢复）。
#[tauri::command]
pub fn purge_literature_batch(
    ids: Vec<i64>,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let tx = c.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare("DELETE FROM 文献 WHERE id=?1")
            .map_err(|e| e.to_string())?;
        for id in &ids {
            stmt.execute(params![id]).map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------- 分组 ----------------

/// 「未分组文献」的哨兵键：在分组计数结果中表示未加入任何分组的文献数。
/// 与前端 App.tsx / Literature.tsx 中「未分组文献」入口使用的 currentGroup 值保持一致。
pub const UNGROUPED_KEY: &str = "__ungrouped__";

#[tauri::command]
pub fn list_groups(state: tauri::State<'_, DbState>) -> Result<GroupList, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let mut stmt = c
        .prepare("SELECT id, 分组名称, 描述 FROM 分组 ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows: Vec<Group> = stmt
        .query_map([], |row| {
            Ok(Group {
                id: row.get(0)?,
                name: row.get(1)?,
                desc: row.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let total = rows.len();
    Ok(GroupList {
        records: rows,
        total,
    })
}

/// 统计每个分组（含其所有子分组）的文献数。
/// 口径与侧边栏「选中某分组显示其及子分组文献」一致：一篇文献带某标签时，
/// 会同时累加到该标签自身及其所有祖先路径。例如标签 `dsge/参数校准`
/// 会让 `dsge` 与 `dsge/参数校准` 各 +1。
/// 返回：分组完整路径 → 文献数；另含一个哨兵键 UNGROUPED_KEY 表示「未分组文献」数。
#[tauri::command]
pub fn count_group_literature(
    state: tauri::State<'_, DbState>,
) -> Result<std::collections::BTreeMap<String, i64>, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let mut dist: std::collections::BTreeMap<String, i64> = Default::default();
    let mut ungrouped: i64 = 0;
    let mut stmt = c
        .prepare("SELECT 分组 FROM 文献 WHERE deleted_at IS NULL")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, Option<String>>(0))
        .map_err(|e| e.to_string())?;
    for g in rows {
        let g = g.map_err(|e| e.to_string())?;
        match g {
            None => ungrouped += 1,
            Some(g) => {
                let tags = split_tags(&g);
                if tags.is_empty() {
                    ungrouped += 1;
                    continue;
                }
                for tag in tags {
                    let parts: Vec<&str> = tag
                        .split('/')
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .collect();
                    if parts.is_empty() {
                        continue;
                    }
                    let mut cur = String::new();
                    for p in &parts {
                        cur = if cur.is_empty() {
                            (*p).to_string()
                        } else {
                            format!("{}/{}", cur, p)
                        };
                        *dist.entry(cur.clone()).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    dist.insert(UNGROUPED_KEY.to_string(), ungrouped);
    Ok(dist)
}

#[tauri::command]
pub fn create_group(
    name: String,
    desc: Option<String>,
    state: tauri::State<'_, DbState>,
) -> Result<Group, String> {
    let desc = desc.unwrap_or_default();
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute(
        "INSERT INTO 分组 (分组名称, 描述) VALUES (?1, ?2)",
        params![name, desc],
    )
    .map_err(|e| e.to_string())?;
    let id = c.last_insert_rowid();
    Ok(Group { id, name, desc })
}

#[tauri::command]
pub fn update_group(
    id: i64,
    name: String,
    desc: Option<String>,
    state: tauri::State<'_, DbState>,
) -> Result<Group, String> {
    let desc = desc.unwrap_or_default();
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute(
        "UPDATE 分组 SET 分组名称=?1, 描述=?2 WHERE id=?3",
        params![name, desc, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(Group { id, name, desc })
}

/// 移动/重命名某个分组：把 old_name 所在的整棵子树（old_name 及所有 old_name/… 后代）
/// 改名为 new_name 前缀，同时同步更新所有文献「分组」字段里的对应路径 token。
#[tauri::command]
pub fn move_group(
    old_name: String,
    new_name: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let old_name = old_name.trim().to_string();
    let new_name = new_name.trim().to_string();
    if old_name.is_empty() {
        return Err("原分组名不能为空".into());
    }
    if new_name.is_empty() {
        return Err("新分组名不能为空".into());
    }
    if old_name == new_name {
        return Ok(());
    }

    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn); // c is &mut rusqlite::Connection

    // 1) 重命名分组表中的本组及其所有后代
    let tx = c.unchecked_transaction().map_err(|e| e.to_string())?;
    {
        // 找出所有 old_name 及 old_name/... 的分组行
        let prefix = format!("{}/", old_name);
        let rows: Vec<(String, i64)> = {
            let mut stmt = tx
                .prepare("SELECT 分组名称, id FROM 分组")
                .map_err(|e| e.to_string())?;
            let it = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map_err(|e| e.to_string())?;
            let mut v = Vec::new();
            for r in it {
                let (n, id) = r.map_err(|e| e.to_string())?;
                if n == old_name || n.starts_with(&prefix) {
                    v.push((n, id));
                }
            }
            v
        };
        // 先把自己改名，再改名后代，避免前缀冲突（new_name 先改名后，
        // 后代前缀从 old 变 new，这里按 name 从长到短处理，刻意把自身放最后）
        let mut self_row: Option<(String, i64)> = None;
        let mut child_rows: Vec<(String, i64)> = Vec::new();
        for (n, id) in rows {
            if n == old_name {
                self_row = Some((n, id));
            } else {
                child_rows.push((n, id));
            }
        }
        // 后代按名字长度降序，保证长路径先改（避免后续依赖旧前缀）
        child_rows.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
        for (n, id) in child_rows {
            let new_n = format!("{}{}", new_name, &n[old_name.len()..]);
            tx.execute(
                "UPDATE 分组 SET 分组名称=?1 WHERE id=?2",
                params![new_n, id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some((_, id)) = self_row {
            tx.execute(
                "UPDATE 分组 SET 分组名称=?1 WHERE id=?2",
                params![new_name, id],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    // 2) 更新文献「分组」字段里的 path token
    {
        let old_prefix = format!("{}/", old_name);
        let rows: Vec<i64> = {
            let mut stmt = tx
                .prepare("SELECT id FROM 文献 WHERE 分组 IS NOT NULL AND 分组 != ''")
                .map_err(|e| e.to_string())?;
            let it = stmt
                .query_map([], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string())?;
            let mut v = Vec::new();
            for r in it {
                v.push(r.map_err(|e| e.to_string())?);
            }
            v
        };
        for id in rows {
            let cur: Option<String> = tx
                .query_row(
                    "SELECT 分组 FROM 文献 WHERE id=?1",
                    params![id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if let Some(cur) = cur {
                let list = split_tags(&cur);
                let mut out: Vec<String> = Vec::with_capacity(list.len());
                let mut changed = false;
                for t in &list {
                    if *t == old_name {
                        if !out.iter().any(|x| x == &new_name) {
                            out.push(new_name.clone());
                        }
                        changed = true;
                    } else if t.starts_with(&old_prefix) {
                        let new_t = format!("{}{}", new_name, &t[old_name.len()..]);
                        if !out.iter().any(|x| x == &new_t) {
                            out.push(new_t);
                        }
                        changed = true;
                    } else {
                        out.push(t.clone());
                    }
                }
                if changed {
                    tx.execute(
                        "UPDATE 文献 SET 分组=?1 WHERE id=?2",
                        params![out.join(","), id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// 删除一个分组及其所有后代：删除分组表中的整棵子树，同时把文献「分组」字段中
/// 属于该子树的 path token 一并移除。
#[tauri::command]
pub fn delete_group(id: i64, name: String, state: tauri::State<'_, DbState>) -> Result<(), String> {
    let name = name.trim().to_string();
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let tx = c.unchecked_transaction().map_err(|e| e.to_string())?;

    {
        // 收集该分组及其所有后代的名字
        let prefix = format!("{}/", name);
        let names: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT 分组名称 FROM 分组")
                .map_err(|e| e.to_string())?;
            let it = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            let mut v = Vec::new();
            for r in it {
                let n = r.map_err(|e| e.to_string())?;
                if n == name || n.starts_with(&prefix) {
                    v.push(n);
                }
            }
            v
        };

        // 从文献「分组」字段移除这些 token
        let lit_ids: Vec<i64> = {
            let mut stmt = tx
                .prepare("SELECT id FROM 文献 WHERE 分组 IS NOT NULL AND 分组 != ''")
                .map_err(|e| e.to_string())?;
            let it = stmt
                .query_map([], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string())?;
            let mut v = Vec::new();
            for r in it {
                v.push(r.map_err(|e| e.to_string())?);
            }
            v
        };
        for lid in lit_ids {
            let cur: Option<String> = tx
                .query_row("SELECT 分组 FROM 文献 WHERE id=?1", params![lid], |r| r.get(0))
                .map_err(|e| e.to_string())?;
            if let Some(cur) = cur {
                let orig = split_tags(&cur);
                let out: Vec<String> = orig
                    .iter()
                    .filter(|t| !names.iter().any(|n| n == *t))
                    .cloned()
                    .collect();
                if out.len() != orig.len() {
                    tx.execute(
                        "UPDATE 文献 SET 分组=?1 WHERE id=?2",
                        params![out.join(","), lid],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }

        // 删除分组表中的子树（含 id 这一行）
        tx.execute("DELETE FROM 分组 WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        for n in names {
            if n != name {
                tx.execute("DELETE FROM 分组 WHERE 分组名称=?1", params![n])
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// 把单篇文献添加到某个分组（追加到「分组」字段，已存在则去重不重复添加）。
#[tauri::command]
pub fn add_literature_group(
    id: i64,
    group: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let g = group.trim().to_string();
    if g.is_empty() {
        return Err("分组名不能为空".into());
    }
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let cur: Option<String> = c
        .query_row(
            "SELECT 分组 FROM 文献 WHERE id=?1 AND deleted_at IS NULL",
            params![id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let mut list = split_tags(cur.as_deref().unwrap_or(""));
    if !list.iter().any(|t| t == &g) {
        list.push(g.clone());
        c.execute(
            "UPDATE 文献 SET 分组=?1 WHERE id=?2",
            params![list.join(","), id],
        )
        .map_err(|e| e.to_string())?;
    }
    let _ = g;
    Ok(())
}

// ---------------- 统计 ----------------

#[tauri::command]
pub fn get_dashboard_stats(state: tauri::State<'_, DbState>) -> Result<DashboardStats, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let total: i64 = c
        .query_row("SELECT COUNT(*) FROM 文献 WHERE deleted_at IS NULL", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    // 今日新增：添加时间在今天 0 点之后（created_at 存本地时间）
    let today: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM 文献 WHERE deleted_at IS NULL AND created_at IS NOT NULL
             AND created_at >= datetime('now','localtime','start of day')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    // 本周新增：自然周（本周一 0 点起）。周一为本周第一天：
    // (strftime('%w')-1+7)%7 = 今天距本周一的天数（周一0…周日6），往前推该天数即本周一
    let week: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM 文献 WHERE deleted_at IS NULL AND created_at IS NOT NULL
             AND created_at >= datetime('now','localtime',
                '-'||((strftime('%w','now','localtime')-1+7)%7)||' days','start of day')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let mut group_dist: std::collections::BTreeMap<String, i64> = Default::default();
    let mut stmt = c
        .prepare("SELECT 分组 FROM 文献 WHERE deleted_at IS NULL")
        .map_err(|e| e.to_string())?;
    {
        let rows = stmt
            .query_map([], |r| r.get::<_, Option<String>>(0))
            .map_err(|e| e.to_string())?;
        for g in rows {
            let g = g.map_err(|e| e.to_string())?;
            if let Some(g) = g {
                for tag in split_tags(&g) {
                    *group_dist.entry(tag).or_insert(0) += 1;
                }
            }
        }
    }

    let mut journal_dist: std::collections::BTreeMap<String, i64> = Default::default();
    let mut stmt2 = c
        .prepare("SELECT 来源期刊 FROM 文献 WHERE deleted_at IS NULL")
        .map_err(|e| e.to_string())?;
    {
        let rows = stmt2
            .query_map([], |r| r.get::<_, Option<String>>(0))
            .map_err(|e| e.to_string())?;
        for j in rows {
            let j = j.map_err(|e| e.to_string())?;
            if let Some(j) = j {
                if !j.trim().is_empty() {
                    *journal_dist.entry(j.trim().to_string()).or_insert(0) += 1;
                }
            }
        }
    }

    let mut author_dist: std::collections::BTreeMap<String, i64> = Default::default();
    let mut stmt3 = c
        .prepare("SELECT 作者 FROM 文献 WHERE deleted_at IS NULL")
        .map_err(|e| e.to_string())?;
    {
        let rows = stmt3
            .query_map([], |r| r.get::<_, Option<String>>(0))
            .map_err(|e| e.to_string())?;
        for a in rows {
            let a = a.map_err(|e| e.to_string())?;
            if let Some(a) = a {
                // 作者分布只统计第一作者
                if let Some(first) = split_authors(&a).into_iter().next() {
                    *author_dist.entry(first).or_insert(0) += 1;
                }
            }
        }
    }

    Ok(DashboardStats {
        total,
        today,
        week,
        group_dist,
        journal_dist,
        author_dist,
    })
}

// 拆分作者名（支持逗号、顿号、分号，也可含“et al.”等整体视为一个作者）
fn split_authors(s: &str) -> Vec<String> {
    s.split(|c: char| c == ',' || c == '，' || c == ';' || c == '；' || c == '、')
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect()
}

fn split_tags(s: &str) -> Vec<String> {
    s.split(|c: char| c == ',' || c == '，' || c == ';' || c == '；')
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect()
}

// ---------------- 批量导入 ----------------

#[tauri::command]
pub fn import_literature_batch(
    items: Vec<ImportItem>,
    state: tauri::State<'_, DbState>,
) -> Result<ImportResult, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let tx = c.transaction().map_err(|e| e.to_string())?;

    let mut created = 0i64;
    let mut failed = Vec::new();
    for it in items {
        let title = it.title.trim().to_string();
        if title.is_empty() {
            failed.push(ImportFailure {
                title: "（空标题）".into(),
                error: "标题为空".into(),
            });
            continue;
        }
        // 重复检查：标题规范化（小写、去空格）比对库里已存在记录（排除回收站），已存在则提示不导入
        use rusqlite::OptionalExtension;
        let norm = title.to_lowercase().replace(' ', "");
        let dup: Option<i64> = tx
            .query_row(
                "SELECT id FROM 文献 WHERE deleted_at IS NULL AND replace(lower(trim(标题)),' ','') = ?1 LIMIT 1",
                [&norm],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if dup.is_some() {
            failed.push(ImportFailure {
                title: title.clone(),
                error: "该文献已存在".into(),
            });
            continue;
        }
        let r = tx.execute(
            r#"INSERT INTO 文献
               (标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 主题, 关键词, 状态, 备注, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now','localtime'))"#,
            params![
                title,
                it.authors,
                it.year,
                it.journal,
                it.doi,
                it.abstract_text,
                it.theme.join(","),
                it.keywords.join(","),
                it.status,
                it.note,
            ],
        );
        match r {
            Ok(_) => created += 1,
            Err(e) => failed.push(ImportFailure {
                title,
                error: e.to_string(),
            }),
        }
    }
    tx.commit().map_err(|e| e.to_string())?;

    Ok(ImportResult {
        created_count: created,
        failed_count: failed.len() as i64,
        failed,
    })
}

// ---------------- 本地 PDF 绑定与打开 ----------------

// 检查本地路径是否存在（用于 UI 判断绑定是否有效）
#[tauri::command]
pub fn check_pdf_exists(path: String) -> bool {
    Path::new(&path).exists()
}

// 用系统默认程序打开本地 PDF
#[tauri::command]
pub fn open_local_pdf(path: String) -> Result<(), String> {
    open::that(&path).map_err(|e| format!("无法打开文件（{path}）：{e}"))
}

// 用系统默认浏览器打开在线链接（http/https 直接打开；裸 DOI 自动补 https://doi.org/）
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let u = url.trim();
    if u.is_empty() {
        return Err("链接为空".into());
    }
    let lower = u.to_lowercase();
    let full = if lower.starts_with("http://") || lower.starts_with("https://") {
        u.to_string()
    } else {
        format!("https://doi.org/{u}")
    };
    open::that(&full).map_err(|e| format!("无法打开链接（{full}）：{e}"))
}

// 将导出文本写入本地文件（导出用）
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

// ---------------- 数据导出（跨电脑迁移） ----------------

/// 将当前数据库（含 WAL 中尚未落盘的数据）完整备份为一个自包含、可独立使用的
/// SQLite 快照文件。导出的 `.db` 文件可拷贝到其他电脑，作为该机的
/// 「文献区目录/literature.db」直接使用（或把文献区目录设到其所在目录）。
#[tauri::command]
pub fn export_database(
    dest_path: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let path = PathBuf::from(dest_path.trim());
    if path.as_os_str().is_empty() {
        return Err("导出文件路径不能为空".into());
    }
    // 确保目标所在父目录存在
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建导出目录：{e}"))?;
    }

    {
        let mut _g_conn = conn(&state);
        let c = c_mut(&mut _g_conn);

        // 先做一次 WAL checkpoint，把尚未落盘的数据尽量合并进主库
        let _ = c
            .execute_batch("PRAGMA wal_checkpoint(FULL)")
            .map_err(|e| e.to_string());

        // 用 SQLite 在线备份 API（backup feature）：绕开 WAL/锁，直接把
        // 内存与磁盘上的完整数据导出为一致、自包含的快照（源库可继续使用）。
        let mut dest_conn = rusqlite::Connection::open(&path).map_err(|e| e.to_string())?;
        let backup = rusqlite::backup::Backup::new(c, &mut dest_conn)
            .map_err(|e| format!("无法创建备份：{e}"))?;
        backup
            .run_to_completion(5, std::time::Duration::from_millis(100), None)
            .map_err(|e| format!("导出失败：{e}"))?;
    }

    Ok(())
}

// ---------------- 数据合并导入（.db 快照） ----------------

/// 合并导入：把一份导出的 .db 快照里「当前库没有」的文献补充进来；
/// 当前库已有的文献一律保留当前版本（不覆盖）。
///
/// 同一篇的判定（按优先级）：
/// - 有真实 DOI（以 10. 开头）→ 用 DOI 判重；
/// - 否则用「标题 + 作者 + 年份」三字段组合判重。
/// 分组表同样按「分组名称」合并补充（当前缺少的才插入）。
#[tauri::command]
pub fn import_database(
    src_path: String,
    db_state: tauri::State<'_, DbState>,
    lit_state: tauri::State<'_, LitDirState>,
    app: tauri::AppHandle,
) -> Result<DirInfo, String> {
    let src = PathBuf::from(src_path.trim());
    if src.as_os_str().is_empty() {
        return Err("要合并的 .db 文件路径不能为空".into());
    }
    if !src.is_file() {
        return Err(format!("找不到 .db 快照文件：{}", src.display()));
    }

    // 1) 校验源文件是有效 SQLite
    let src_conn = Connection::open(&src)
        .map_err(|e| format!("无法打开快照文件（可能不是有效的 .db）：{e}"))?;
    {
        let ok: bool = src_conn
            .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
            .map(|v| v == "ok")
            .unwrap_or(false);
        if !ok {
            return Err("快照文件完整性检查未通过，拒绝导入".into());
        }
    }

    // 2) 当前文献区目录与当前连接（合并是追加，不关闭/重建连接）
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = load_config(&app_dir);
    let lit_dir = lit_state
        .0
        .lock()
        .unwrap()
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| resolve_database_dir(&app_dir, &cfg));
    let db_path = database_path(&lit_dir);
    let guard = db_state.0.lock().unwrap();
    let cur = guard
        .as_ref()
        .ok_or_else(|| "数据库连接不可用".to_string())?;

    // 3) 读当前库 → 分两类：
    //    cur_keys：正常文献（deleted_at IS NULL）判重键集合——命中视为"已有"，跳过保留当前；
    //    trash_map：回收站（deleted_at IS NOT NULL）判重键 → id，合并时用于"恢复"被删文献。
    fn dedup_key(doi: &str, title: &str, authors: &str, year: Option<i64>) -> String {
        let d = doi.trim();
        if d.starts_with("10.") {
            return format!("D:{}", d);
        }
        format!(
            "T:{}|{}|{}",
            title.trim(),
            authors.trim(),
            year.map(|y| y.to_string()).unwrap_or_default()
        )
    }

    let mut cur_keys: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut trash_map: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
    {
        let mut stmt = cur
            .prepare("SELECT IFNULL(DOI链接,''), IFNULL(标题,''), IFNULL(作者,''), 年份, id, IFNULL(deleted_at,'') FROM 文献")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0).unwrap_or_default(),
                    r.get::<_, String>(1).unwrap_or_default(),
                    r.get::<_, String>(2).unwrap_or_default(),
                    r.get::<_, Option<i64>>(3).unwrap_or(None),
                    r.get::<_, i64>(4).unwrap_or(0),
                    r.get::<_, String>(5).unwrap_or_default(),
                ))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (doi, t, a, y, id, deleted) = r.map_err(|e| e.to_string())?;
            let k = dedup_key(&doi, &t, &a, y);
            if deleted.is_empty() {
                cur_keys.insert(k);
            } else {
                trash_map.entry(k).or_insert(id);
            }
        }
    }

    // 4) 读源库全部文献，逐条合并
    let mut stmt = src_conn
        .prepare(
            "SELECT IFNULL(标题,''), IFNULL(作者,''), IFNULL(年份, NULL), IFNULL(来源期刊,''), \
             IFNULL(DOI链接,''), IFNULL(摘要,''), IFNULL(主题,''), IFNULL(关键词,''), \
             IFNULL(状态,''), IFNULL(备注,''), IFNULL(PDF链接,''), IFNULL(分组,'') FROM 文献",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0).unwrap_or_default(),
                r.get::<_, String>(1).unwrap_or_default(),
                r.get::<_, Option<i64>>(2).unwrap_or(None),
                r.get::<_, String>(3).unwrap_or_default(),
                r.get::<_, String>(4).unwrap_or_default(),
                r.get::<_, String>(5).unwrap_or_default(),
                r.get::<_, String>(6).unwrap_or_default(),
                r.get::<_, String>(7).unwrap_or_default(),
                r.get::<_, String>(8).unwrap_or_default(),
                r.get::<_, String>(9).unwrap_or_default(),
                r.get::<_, String>(10).unwrap_or_default(),
                r.get::<_, String>(11).unwrap_or_default(),
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut restored = 0usize;
    for (title, authors, year, journal, doi, abstract_text, theme, keywords, status, note, pdf, group) in rows {
        if title.trim().is_empty() {
            skipped += 1;
            continue;
        }
        let k = dedup_key(&doi, &title, &authors, year);
        if cur_keys.contains(&k) {
            skipped += 1;
            continue; // 当前已有 → 以当前为准，跳过
        }
        // 当前回收站里有同篇 → 恢复它（清空 deleted_at，保留原记录）
        if let Some(&tid) = trash_map.get(&k) {
            cur.execute(
                "UPDATE 文献 SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
                params![tid],
            )
            .map_err(|e| format!("恢复文献失败：{e}"))?;
            cur_keys.insert(k);
            restored += 1;
            continue;
        }
        cur.execute(
            "INSERT INTO 文献 (标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 主题, 关键词, 状态, 备注, PDF链接, 分组, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,datetime('now','localtime'))",
            params![
                title.trim(),
                authors.trim(),
                year,
                journal.trim(),
                doi.trim(),
                abstract_text.trim(),
                theme.trim(),
                keywords.trim(),
                status.trim(),
                note.trim(),
                pdf.trim(),
                group.trim(),
            ],
        )
        .map_err(|e| format!("插入文献失败：{e}"))?;
        cur_keys.insert(k);
        added += 1;
    }

    // 5) 合并分组表：当前缺少的分组补充
    {
        let mut gstmt = src_conn
            .prepare("SELECT IFNULL(分组名称,''), IFNULL(描述,'') FROM 分组")
            .map_err(|e| e.to_string())?;
        let gs = gstmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0).unwrap_or_default(),
                    r.get::<_, String>(1).unwrap_or_default(),
                ))
            })
            .map_err(|e| e.to_string())?;
        for g in gs {
            let (name, desc) = g.map_err(|e| e.to_string())?;
            if name.trim().is_empty() {
                continue;
            }
            let exists: Option<i64> = cur
                .query_row(
                    "SELECT COUNT(*) FROM 分组 WHERE 分组名称 = ?1",
                    params![name.trim()],
                    |r| r.get(0),
                )
                .ok();
            if exists == Some(0) {
                cur.execute(
                    "INSERT INTO 分组 (分组名称, 描述) VALUES (?1, ?2)",
                    params![name.trim(), desc.trim()],
                )
                .map_err(|e| format!("插入分组失败：{e}"))?;
            }
        }
    }
    drop(guard);

    Ok(DirInfo {
        configured: cfg.literature_dir.is_some(),
        dir: normalized_path_str(&lit_dir),
        db_path: normalized_path_str(&db_path),
        imported_new: Some(added),
        imported_skipped: Some(skipped),
        imported_restored: Some(restored),
    })
}

// ---------------- EndNote 导入（.enl / .enlx） ----------------

/// 读取 EndNote 题录文件，返回其中可解析的 XML 文本。
/// - .enl：直接读取 XML 文本。
/// - .enlx：为 EndNote 压缩库（zip），解压并汇总其中的 XML 题录数据。
#[tauri::command]
pub fn read_endnote_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let lower = path.to_lowercase();
    let bytes = std::fs::read(p).map_err(|e| format!("读取文件失败：{e}"))?;

    if lower.ends_with(".enlx") {
        let reader = std::io::Cursor::new(bytes);
        let mut archive =
            zip::ZipArchive::new(reader).map_err(|e| format!("无法打开 .enlx（zip 压缩库）：{e}"))?;
        let mut xml_parts: Vec<String> = Vec::new();
        for i in 0..archive.len() {
            let mut f = archive
                .by_index(i)
                .map_err(|e| format!("读取压缩项失败：{e}"))?;
            let name = f.name().to_lowercase();
            // 只取 XML 题录数据，跳过缩略图/图片等二进制或超大文件
            if name.ends_with(".xml") && f.size() < 80 * 1024 * 1024 {
                let mut buf = String::new();
                f.read_to_string(&mut buf)
                    .map_err(|e| format!("解压读取失败：{e}"))?;
                if buf.contains("<record") || buf.contains("<records") {
                    xml_parts.push(buf);
                }
            }
        }
        if xml_parts.is_empty() {
            return Err("在 .enlx 中未找到 XML 题录数据".into());
        }
        Ok(xml_parts.join("\n"))
    } else {
        // .enl（或其它）；EndNote 库 XML 通常为 UTF-8
        let text = String::from_utf8(bytes)
            .map_err(|e| format!("文件不是有效 UTF-8 文本（{e}），.enl 应为 XML 格式"))?;
        Ok(text)
    }
}

// ---------------- EndNote 导出（.enw 标签格式） ----------------

/// 把一条文献记录转为 EndNote Import（.enw）标签块。
/// EndNote 用「文件 → 导入 → 文件 → EndNote Import」即可导入。
fn lit_to_endnote_enw(
    title: &str,
    authors: &str,
    year: Option<i64>,
    journal: &str,
    doi: &str,
    abstract_text: &str,
    keywords: &str,
    note: &str,
    group: Option<&str>,
    pdf_link: &str,
) -> String {
    let mut x = String::from("%0 Journal Article\n");
    // 作者按常见分隔符拆分为多条 %A
    for a in authors
        .split([',', '，', ';', '；'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        x.push_str(&format!("%A {a}\n"));
    }
    if !title.is_empty() {
        x.push_str(&format!("%T {}\n", title.trim()));
    }
    if !journal.is_empty() {
        x.push_str(&format!("%J {}\n", journal.trim()));
    }
    if let Some(y) = year {
        x.push_str(&format!("%D {y}\n"));
    }
    if !doi.is_empty() {
        x.push_str(&format!("%R {}\n", doi.trim()));
    }
    if !abstract_text.is_empty() {
        x.push_str(&format!("%X {}\n", abstract_text.trim()));
    }
    if !keywords.is_empty() {
        for k in keywords
            .split([',', '，', ';', '；'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            x.push_str(&format!("%K {k}\n"));
        }
    }
    if let Some(g) = group {
        if !g.is_empty() {
            x.push_str(&format!("%M {}\n", g.replace(',', ";").replace('，', ";")));
        }
    }
    if !note.is_empty() {
        // %< 对应 EndNote 的 Research Notes 字段（区别于 %Z=Notes）
        x.push_str(&format!("%< {}\n", note.trim()));
    }
    if !pdf_link.is_empty() {
        x.push_str(&format!("%U {}\n", pdf_link.trim()));
    }
    x
}

/// 导出全部文献为 EndNote Import 标签格式（.enw）。
/// 以空行分隔多条记录，EndNote 可直接用「文件 → 导入 → 文件 → EndNote Import」导入。
#[tauri::command]
pub fn export_endnote(
    dest_path: String,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let path = PathBuf::from(dest_path.trim());
    if path.as_os_str().is_empty() {
        return Err("导出文件路径不能为空".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建导出目录：{e}"))?;
    }

    // 读全部文献
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let mut stmt = c
        .prepare("SELECT 标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 关键词, 备注, PDF链接, 分组 FROM 文献 ORDER BY 年份 DESC, id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0).unwrap_or_default(),
                row.get::<_, String>(1).unwrap_or_default(),
                row.get::<_, Option<i64>>(2).unwrap_or(None),
                row.get::<_, String>(3).unwrap_or_default(),
                row.get::<_, String>(4).unwrap_or_default(),
                row.get::<_, String>(5).unwrap_or_default(),
                row.get::<_, String>(6).unwrap_or_default(),
                row.get::<_, String>(7).unwrap_or_default(),
                row.get::<_, String>(8).unwrap_or_default(),
                row.get::<_, Option<String>>(9).unwrap_or(None),
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    // EndNote Import 标签格式（.enw）：每条记录为「标签 + 值」行，记录间空行分隔。
    let mut enw = String::new();
    for (i, (title, authors, year, journal, doi, abs, kw, note, pdf, grp)) in rows
        .iter()
        .enumerate()
    {
        if i > 0 {
            enw.push('\n');
        }
        enw.push_str(&lit_to_endnote_enw(
            title, authors, *year, journal, doi, abs, kw, note, grp.as_deref(), pdf,
        ));
    }

    std::fs::write(&path, enw).map_err(|e| format!("写入文件失败：{e}"))?;

    Ok(())
}

// ---------------- 弹窗状态（Cmd+W 拦截） ----------------

/// 前端上报「当前是否有弹窗打开」。
/// 供窗口关闭请求处理程序判断：有弹窗时不关闭窗口、改为关闭弹窗。
#[tauri::command]
pub fn set_modal_open(state: tauri::State<ModalOpen>, open: bool) {
    *state.0.lock().unwrap() = open;
}

// ---------------- 期刊导航用户编辑覆盖 ----------------

/// 一次期刊覆盖记录（用户手动编辑过的官网 URL / 影响因子）。
/// 未覆盖的字段为 None，前端回退到静态目录默认值。
#[derive(Debug, Clone, Serialize)]
pub struct JournalOverride {
    /// ssci / cssci
    pub panel: String,
    /// 期刊在静态目录中的序号
    pub id: i64,
    pub url: Option<String>,
    pub r#if: Option<f64>,
}

/// 读取全部期刊覆盖记录（用户对官网 URL / 影响因子的手动编辑）。
#[tauri::command]
pub fn get_journal_overrides(state: tauri::State<'_, DbState>) -> Result<Vec<JournalOverride>, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let mut stmt = c
        .prepare("SELECT panel, id, url, if FROM 期刊")
        .map_err(|e| e.to_string())?;
    let rows: Vec<JournalOverride> = stmt
        .query_map([], |row| {
            Ok(JournalOverride {
                panel: row.get(0)?,
                id: row.get(1)?,
                url: row.get(2)?,
                r#if: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 保存（或清除）一条期刊覆盖记录。
/// - url / if 传 Some(...) 表示写入新值；传 None 表示保留该字段原值。
/// - 若 url 与 if 均为 None（清除覆盖），则整条记录删除，回退到静态默认。
#[tauri::command]
pub fn set_journal_override(
    panel: String,
    id: i64,
    url: Option<String>,
    r#if: Option<f64>,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let panel = panel.trim();
    if !matches!(panel, "ssci" | "cssci") {
        return Err("panel 必须是 ssci 或 cssci".into());
    }

    // 读取现有记录（若存在），以便支持「仅改一个字段」的语义
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);

    let mut stmt = c
        .prepare("SELECT url, if FROM 期刊 WHERE panel=?1 AND id=?2")
        .map_err(|e| e.to_string())?;
    let existing = stmt
        .query_row(params![panel, id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<f64>>(1)?,
            ))
        })
        .ok();

    let new_url = url.or(existing.as_ref().and_then(|(u, _)| u.clone()));
    let new_if = r#if.or(existing.as_ref().and_then(|(_, i)| *i));

    // 两个字段都为空 → 清除覆盖，回退静态默认；否则 UPSERT
    if new_url.is_none() && new_if.is_none() {
        c.execute(
            "DELETE FROM 期刊 WHERE panel=?1 AND id=?2",
            params![panel, id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        c.execute(
            "INSERT INTO 期刊 (panel, id, url, if) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(panel, id) DO UPDATE SET url=excluded.url, if=excluded.if",
            params![panel, id, new_url, new_if],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}



// ---------------- 期刊导航：新增 / 删除 / 还原 / 彻底删除 ----------------

/// 一条完整期刊记录（含用户新增、删除标记、覆盖）。
/// 字段含静态目录所没有的 is_custom / deleted_at，用于前端合并展示。
#[derive(Debug, Clone, Serialize)]
pub struct JournalRecord {
    pub panel: String,
    pub id: i64,
    pub name: Option<String>,
    pub issn: Option<String>,
    pub level: Option<i64>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub url: Option<String>,
    #[serde(rename = "if")]
    pub ifv: Option<f64>,
    pub is_custom: bool,
    pub deleted_at: Option<String>,
}

fn row_to_journal_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<JournalRecord> {
    Ok(JournalRecord {
        panel: row.get(0)?,
        id: row.get(1)?,
        name: row.get(2)?,
        issn: row.get(3)?,
        level: row.get(4)?,
        kind: row.get(5)?,
        url: row.get(6)?,
        ifv: row.get(7)?,
        is_custom: row.get::<_, i64>(8)? != 0,
        deleted_at: row.get(9)?,
    })
}

const JREC_COLS: &str = "panel, id, name, issn, level, type, url, if, is_custom, deleted_at";

/// 读取全部期刊记录（自定义新增 + 删除标记 + 编辑覆盖）。
/// 前端据此把静态目录 + 自定义期刊合并展示。
#[tauri::command]
pub fn list_journal_records(state: tauri::State<'_, DbState>) -> Result<Vec<JournalRecord>, String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    let sql = format!("SELECT {JREC_COLS} FROM 期刊");
    let mut stmt = c.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], row_to_journal_record)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 添加一条用户自定义期刊。
/// 参数：panel(ssci/cssci)、name(必填)、issn、level(SSCI分区)、type(CSSCI版本)、url、if。
/// 返回新分配的负数 id（避开静态目录正数 id）。
#[tauri::command]
pub fn add_journal(
    panel: String,
    name: String,
    issn: Option<String>,
    level: Option<i64>,
    r#type: Option<String>,
    url: Option<String>,
    ifv: Option<f64>,
    state: tauri::State<'_, DbState>,
) -> Result<i64, String> {
    let panel = panel.trim().to_string();
    if !matches!(panel.as_str(), "ssci" | "cssci") {
        return Err("分类必须是 ssci 或 cssci".into());
    }
    let name = name.trim();
    if name.is_empty() {
        return Err("期刊名称不能为空".into());
    }

    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);

    // 分配负数自增 id：取当前 panel 下最小 id，再 -1（初始为 -1）
    let min_id: i64 = c
        .query_row(
            "SELECT MIN(id) FROM 期刊 WHERE panel=?1 AND id<0",
            params![panel],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let new_id = min_id - 1;

    c.execute(
        "INSERT INTO 期刊 (panel, id, name, issn, level, type, url, if, is_custom)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1)",
        params![
            panel,
            new_id,
            name,
            issn.map(|s| s.trim().to_string()),
            level,
            r#type.map(|s| s.trim().to_string()),
            url.map(|s| s.trim().to_string()),
            ifv,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(new_id)
}

/// 软删除一条期刊（静态或自定义）→ 进垃圾桶。deleted_at 记录当前时间。
/// 对静态期刊，若该 (panel,id) 尚无任何记录，则插入一条仅带删除标记的记录。
#[tauri::command]
pub fn delete_journal(
    panel: String,
    id: i64,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);

    // 已有记录（覆盖/自定义）→ 直接更新删除标记；无记录 → 插入仅含删除标记的记录
    let exists: bool = c
        .query_row(
            "SELECT 1 FROM 期刊 WHERE panel=?1 AND id=?2",
            params![panel, id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if exists {
        c.execute(
            "UPDATE 期刊 SET deleted_at = datetime('now','localtime') WHERE panel=?1 AND id=?2",
            params![panel, id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        c.execute(
            "INSERT INTO 期刊 (panel, id, deleted_at) VALUES (?1, ?2, datetime('now','localtime'))",
            params![panel, id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 还原一条被删除的期刊（清空 deleted_at）。自定义期刊还原后重新显示在目录。
#[tauri::command]
pub fn restore_journal(
    panel: String,
    id: i64,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute(
        "UPDATE 期刊 SET deleted_at = NULL WHERE panel=?1 AND id=?2",
        params![panel, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 彻底删除一条期刊记录（垃圾桶内不可恢复）。仅物理删除数据库记录。
#[tauri::command]
pub fn purge_journal(
    panel: String,
    id: i64,
    state: tauri::State<'_, DbState>,
) -> Result<(), String> {
    let mut _g_conn = conn(&state);
    let c = c_mut(&mut _g_conn);
    c.execute(
        "DELETE FROM 期刊 WHERE panel=?1 AND id=?2",
        params![panel, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------- 双击打开题录文件（macOS Open With 等） ----------------

/// 前端启动后主动拉取「双击打开」传入的题录文件路径（.ris / .enw / .bib），
/// 取出后清空缓冲，避免下次重复处理。
/// 冷启动时（macOS 的 RunEvent::Opened 可能早于窗口/前端就绪送达）依赖此命令兜底；
/// 热启动时还会通过事件实时推送，二者互不冲突。
#[tauri::command]
pub fn take_opened_files() -> Result<Vec<String>, String> {
    let mut guard = crate::OPENED_FILES.lock().map_err(|e| e.to_string())?;
    Ok(std::mem::take(&mut *guard))
}


