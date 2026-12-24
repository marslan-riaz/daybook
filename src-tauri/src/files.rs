//! Export, backup and restore files. The Save and Open dialogs are shown from here
//! and the file is written or read here, so the frontend can only touch a file the
//! user picked in a system dialog.

use std::fs;

use chrono::Local;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;

/// Restoring reads at most this much, to fail clearly on a wrong file.
const MAX_READ_BYTES: u64 = 100 * 1024 * 1024;

/// Shows a Save dialog and writes `contents` to the chosen file.
/// Returns the path, or None if the user cancelled.
#[tauri::command]
pub async fn save_file<R: Runtime>(
    app: AppHandle<R>,
    default_name: String,
    filter_name: String,
    extensions: Vec<String>,
    contents: Vec<u8>,
) -> Result<Option<String>, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let picked = app
        .dialog()
        .file()
        .set_file_name(default_name)
        .add_filter(filter_name, &extensions)
        .blocking_save_file();
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, contents).map_err(|e| format!("Could not save the file: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Shows an Open dialog and returns the chosen file's text, or None if cancelled.
#[tauri::command]
pub async fn open_text_file<R: Runtime>(
    app: AppHandle<R>,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let picked = app.dialog().file().add_filter(filter_name, &extensions).blocking_pick_file();
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_READ_BYTES {
        return Err("The file is too large to be a Nudge backup.".into());
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("Could not read the file: {e}"))
}

/// Writes a copy of the current data to `<app data>/backups/` before a restore
/// replaces it. Returns the file path.
#[tauri::command]
pub fn write_safety_backup<R: Runtime>(app: AppHandle<R>, contents: String) -> Result<String, String> {
    crate::mode::require_local(&app)?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("before-restore-{}.json", Local::now().format("%Y-%m-%d-%H%M%S"));
    let path = dir.join(name);
    fs::write(&path, contents).map_err(|e| format!("Could not write the safety backup: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}
