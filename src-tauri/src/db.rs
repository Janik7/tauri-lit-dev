use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// 数据库文件名（存于「文献区目录」下）
pub const DB_FILENAME: &str = "literature.db";

/// 配置文件名（存于应用数据目录，仅记录文献区目录路径，与用户数据解耦）
pub const CONFIG_FILENAME: &str = "config.json";

/// 应用配置：记录“文献区目录”——用户选定、集中存放文献数据（数据库/分组/标注）的位置。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    /// 文献区根目录绝对路径；未配置为 None（首次启动待用户自行设定）
    pub literature_dir: Option<String>,
    /// 默认参考文献导出格式：jjyj（经济研究）/ sjjj（世界经济）/ gb（GB·GB/T 7714）；
    /// 未配置则取前端默认“经济研究”。
    pub export_format: Option<String>,
}

/// 全局数据库连接句柄（由 Tauri 管理）。
/// 用 Option 承载，便于切换/迁移文献区目录时关闭旧连接、重开新连接。
pub struct DbState(pub Mutex<Option<Connection>>);

/// 当前生效的文献区目录（缓存，供命令读取展示）。None 表示尚未配置。
pub struct LitDirState(pub Mutex<Option<String>>);

/// 全局数据库连接句柄（由 Tauri 管理）
pub fn init_db(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS 文献 (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            标题        TEXT NOT NULL,
            作者        TEXT,
            年份        INTEGER,
            来源期刊    TEXT,
            DOI链接     TEXT,
            摘要        TEXT,
            主题        TEXT,
            关键词      TEXT,
            状态        TEXT,
            备注        TEXT,
            长备注      TEXT,
            PDF链接     TEXT,
            分组        TEXT
        );

        CREATE TABLE IF NOT EXISTS 分组 (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            分组名称    TEXT NOT NULL UNIQUE,
            描述        TEXT
        );

        -- 期刊导航数据（基于静态目录 + 用户新增/删除/编辑覆盖）
        -- panel：ssci / cssci
        -- id：静态目录中的序号（正数）；用户自定义新增期刊用负数（-1,-2,…）
        -- is_custom：1=用户新增期刊；0=静态期刊的覆盖/删除记录
        -- deleted_at：非空=在垃圾桶（软删除，含静态期刊的删除标记与自定义期刊的删除）
        CREATE TABLE IF NOT EXISTS 期刊 (
            panel       TEXT NOT NULL,
            id          INTEGER NOT NULL,
            name        TEXT,
            issn        TEXT,
            level       INTEGER,
            type        TEXT,
            url         TEXT,
            if          REAL,
            is_custom   INTEGER NOT NULL DEFAULT 0,
            deleted_at  TEXT,
            PRIMARY KEY (panel, id)
        );
        "#,
    )?;

    // 文献表软删除迁移：为「回收站」新增 deleted_at 列（NULL=正常，非空=在回收站，值为删除时间）
    ensure_column(conn, "文献", "deleted_at", "TEXT")?;

    // 文献「长备注」迁移：详情页使用的长文本备注（批注弹窗可编辑）
    ensure_column(conn, "文献", "长备注", "TEXT")?;

    // 文献「创建时间」迁移：记录添加时刻（本地时间，YYYY-MM-DD HH:MM:SS），
    // 用于概览页「今日新增 / 本周新增」统计。历史文献为 NULL（不算新增）。
    ensure_column(conn, "文献", "created_at", "TEXT")?;

    // 期刊表迁移：旧版仅有 panel/id/url/if，为支持「新增/删除期刊」补齐字段列
    ensure_column(conn, "期刊", "name", "TEXT")?;
    ensure_column(conn, "期刊", "issn", "TEXT")?;
    ensure_column(conn, "期刊", "level", "INTEGER")?;
    ensure_column(conn, "期刊", "type", "TEXT")?;
    ensure_column(conn, "期刊", "is_custom", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(conn, "期刊", "deleted_at", "TEXT")?;

    // 清理回收站：物理删除超过 7 天的文献（回收站只保留最近 7 天）
    conn.execute(
        "DELETE FROM 文献 WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now','-7 days')",
        [],
    )?;

    // 首次种子数据：迁移自资料库「文献研读」页面的现有记录
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM 文献", [], |r| r.get(0))?;
    if count == 0 {
        seed_literature(conn)?;
    }
    let gcount: i64 = conn.query_row("SELECT COUNT(*) FROM 分组", [], |r| r.get(0))?;
    if gcount == 0 {
        conn.execute(
            "INSERT INTO 分组 (分组名称, 描述) VALUES (?1, ?2)",
            params!["dsge", "dsge"],
        )?;
    }

    Ok(())
}

/// 若数据表缺少指定列则补加（轻量迁移）。返回是否新增。
fn ensure_column(
    conn: &Connection,
    table: &str,
    column: &str,
    decl: &str,
) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
    for c in cols {
        if c? == column {
            return Ok(false); // 已存在，无需迁移
        }
    }
    conn.execute(
        &format!("ALTER TABLE {table} ADD COLUMN {column} {decl}"),
        [],
    )?;
    Ok(true)
}

fn seed_literature(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        r#"INSERT INTO 文献
           (标题, 作者, 年份, 来源期刊, DOI链接, 摘要, 主题, 关键词, 状态, 备注, PDF链接, 分组)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)"#,
        params![
            "收入分配视角下中国“扩内需”的政策协同研究",
            "何剑,张梦婷,许丽萍,郑智勇",
            2021,
            "财经研究",
            "10.16538/j.cnki.jfe.20210416.402",
            "在我国扩大内需的关键时期，由劳动者收入分配问题引发的内需波动现象突出，而宏观政策发力可能主要参照居民收入状态，来配置政策操作机制。因此，对新时期工资形成机制和政策协同机制的探究，能够为我国找准内需提振的方向和搭建内需提振的政策指南提供理论支撑。文章在异质性家庭DSGE模型中引入劳动工资形成过程，一方面检验劳动者议价能力和工资粘性对内需的影响，以及二者受其他外生冲击的影响；另一方面检验财政货币政策、最低工资标准政策协同在缓解外生冲击对内需不利影响中的效果，并且在居民部门中进行政策协同机制的验证。研究发现：一是我国内需情况与居民收入分配有关，主要表现为劳动者议价能力不足和工资粘性对经济的消极影响，并且这种影响随着非李嘉图等价家庭比例的增加而愈加明显；二是政策间协同可以有效抑制外生冲击所导致的内需波动，进而增进社会福利，其中协同机制下的财政政策效果更为明显；三是要达到最优的政策协同效果，需要考虑政策目标的平衡和政策搭配的时机。文章从收入分配角度分析了我国内需情况，提供了政策协同向度的模拟，为设计“扩内需”的针对性政策提供了参考依据。",
            "",
            "收入分配;劳动者议价能力;工资粘性;扩内需;政策协同",
            "待拆解",
            "",
            "",
            ""
        ],
    )?;
    Ok(())
}

/// 打开（或新建）数据库文件
pub fn open_db(db_path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(conn)
}

// ---------------- 配置读写 ----------------

/// 配置文件路径（位于应用数据目录）
pub fn config_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CONFIG_FILENAME)
}

/// 读取配置；文件缺失或解析失败时返回默认（未配置）。
pub fn load_config(app_data_dir: &Path) -> AppConfig {
    std::fs::read_to_string(config_path(app_data_dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// 写回配置。
pub fn save_config(app_data_dir: &Path, cfg: &AppConfig) -> std::io::Result<()> {
    std::fs::create_dir_all(app_data_dir)?;
    std::fs::write(
        config_path(app_data_dir),
        serde_json::to_string_pretty(cfg)?,
    )
}

/// 从配置解析出文献区目录；未配置时回退到应用数据目录（临时默认位置）。
pub fn resolve_database_dir(app_data_dir: &Path, cfg: &AppConfig) -> PathBuf {
    cfg.literature_dir
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| app_data_dir.to_path_buf())
}

/// 数据库文件路径（位于文献区目录下）
pub fn database_path(lit_dir: &Path) -> PathBuf {
    lit_dir.join(DB_FILENAME)
}
