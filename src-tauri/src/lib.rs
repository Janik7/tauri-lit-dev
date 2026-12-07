mod commands;
mod db;

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};

use db::{
    DbState, LitDirState, database_path, init_db, load_config, open_db, resolve_database_dir,
};

/// 当前是否有弹窗打开（由前端上报）。
/// 用于拦截 Cmd+W：有弹窗时阻止关窗口并改为关闭弹窗，无弹窗时才允许关闭窗口（关闭软件）。
#[derive(Default)]
pub struct ModalOpen(pub Mutex<bool>);

/// 双击打开（macOS「打开方式 / 默认打开」）传入的题录文件路径缓冲（.ris / .enw / .bib）。
/// 用全局 static 而非 managed state 的原因：macOS 的 RunEvent::Opened 可能在 setup 完成、
/// managed state 建好之前送达，访问 state 会 panic；全局缓冲 + 前端启动时主动拉取最稳妥。
pub(crate) static OPENED_FILES: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // 文献区根目录：
            // - 已配置（config.json 记录过用户设定的文献区目录）→ 使用该目录
            // - 未配置（首次启动，待用户自行设定）→ 临时回退到应用数据目录，前端引导用户设定
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("无法获取应用数据目录");
            let cfg = load_config(&app_dir);
            let lit_dir = resolve_database_dir(&app_dir, &cfg);
            std::fs::create_dir_all(&lit_dir).expect("无法创建文献区目录");

            let db_path = database_path(&lit_dir);
            let conn = open_db(&db_path).expect("无法打开数据库");
            init_db(&conn).expect("数据库初始化失败");

            let lit_dir_str = lit_dir.to_string_lossy().to_string();
            app.manage(DbState(Mutex::new(Some(conn))));
            app.manage(LitDirState(Mutex::new(Some(lit_dir_str))));
            app.manage(ModalOpen(Mutex::new(false)));
            Ok(())
        })
        .on_window_event(|window, event| {
            // Cmd+W（macOS）/ Ctrl+W（Windows/Linux）触发关闭窗口：
            // 若有弹窗打开，阻止关窗口，改为通知前端关闭最上层弹窗；无弹窗时才真正关闭软件。
            if let WindowEvent::CloseRequested { api, .. } = event {
                let has_modal = *window.state::<ModalOpen>().0.lock().unwrap();
                if has_modal {
                    api.prevent_close();
                    let _ = window.emit("close-top-modal", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // 文献区目录（存储位置配置）
            commands::get_literature_dir,
            commands::set_literature_dir,
            // 默认导出格式配置
            commands::get_export_format,
            commands::set_export_format,
            // 文献
            commands::list_literature,
            commands::get_literature,
            commands::create_literature,
            commands::update_literature,
            commands::update_literature_pdf,
            commands::update_literature_note,
            commands::delete_literature,
            commands::delete_literature_batch,
            // 回收站（软删除 / 还原 / 彻底删除）
            commands::list_trash,
            commands::restore_literature,
            commands::restore_literature_batch,
            commands::purge_literature,
            commands::purge_literature_batch,
            // 分组
            commands::list_groups,
            commands::count_group_literature,
            commands::create_group,
            commands::update_group,
            commands::delete_group,
            commands::move_group,
            commands::add_literature_group,
            // 统计
            commands::get_dashboard_stats,
            // 导入
            commands::import_literature_batch,
            // 本地 PDF
            commands::check_pdf_exists,
            commands::open_local_pdf,
            // 打开在线链接（系统默认浏览器）
            commands::open_url,
            // 期刊导航用户编辑覆盖（官网 URL / 影响因子）
            commands::get_journal_overrides,
            commands::set_journal_override,
            // 期刊导航：新增 / 删除 / 还原 / 彻底删除 / 记录读取
            commands::list_journal_records,
            commands::add_journal,
            commands::delete_journal,
            commands::restore_journal,
            commands::purge_journal,
            // 前端上报是否有弹窗打开（用于 Cmd+W 拦截）
            commands::set_modal_open,
            // 导出写文件
            commands::write_text_file,
            // 数据导出（跨电脑迁移）
            commands::export_database,
            // 数据恢复（.db 快照导入）
            commands::import_database,
            // EndNote 导入（.enl / .enlx）
            commands::read_endnote_file,
            // EndNote 导出（.enl / .enlx）
            commands::export_endnote,
            // 双击打开题录文件：前端启动后主动拉取缓冲路径
            commands::take_opened_files,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // macOS 双击用「打开方式 / 默认打开」打开题录文件时，系统通过 Apple Event 传入文件路径，
            // Tauri 以 RunEvent::Opened 转发。可能早于 setup / 前端就绪送达（冷启动），故先写入
            // 全局缓存（前端启动后主动拉取），再向已就绪的窗口实时推送一次。
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let files: Vec<String> = urls
                    .into_iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .filter(|p| {
                        p.ends_with(".ris") || p.ends_with(".enw") || p.ends_with(".bib")
                    })
                    .collect();
                if !files.is_empty() {
                    if let Ok(mut guard) = OPENED_FILES.lock() {
                        guard.extend(files.iter().cloned());
                    }
                    // 窗口若已就绪，实时推送给前端（热启动场景）
                    let _ = app.emit("open-files", files);
                }
            }
        });
}
