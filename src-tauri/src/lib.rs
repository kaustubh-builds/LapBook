//! LapBook — Tauri v2 Desktop Host
//!
//! Responsibilities:
//!  - Registers `tauri_plugin_fs` so the React frontend can perform atomic
//!    local writes inside `Documents/OldBookNotes/` (pages, backups, trash).
//!  - Registers `tauri_plugin_dialog` for native Save dialogs during
//!    Markdown / JSON notebook exports.
//!  - Exposes a minimal read-only command (`get_notes_directory`) so the
//!    Safe Local Auto-Save popover can display the exact OS folder path.

use tauri::Manager;

/// Root storage directory name inside the user's OS `Documents` folder.
/// Must stay matched with `APP_CONFIG.identity.storageFolder` so existing
/// user notebooks in `Documents/OldBookNotes` remain untouched.
const STORAGE_FOLDER: &str = "OldBookNotes";

/// Returns the resolved filesystem path for `Documents/OldBookNotes/`
/// (or a friendly fallback string if the OS document directory is unset).
#[tauri::command]
fn get_notes_directory(app: tauri::AppHandle) -> String {
    match app.path().document_dir() {
        Ok(dir) => dir.join(STORAGE_FOLDER).to_string_lossy().into_owned(),
        Err(_) => format!("Documents/{STORAGE_FOLDER}"),
    }
}

/// Configures plugins, IPC commands, and launches the LapBook window.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![get_notes_directory])
        .run(tauri::generate_context!())
        .expect("error while running LapBook desktop application");
}
