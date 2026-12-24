//! Where this Mac's Nudge keeps its data: on this Mac (SQLite, the default) or in the cloud
//! (Supabase). The choice is made by the user, kept in `<app config>/storage-mode.json`, read once
//! at launch and changed only by restarting, so one run never touches both.
//!
//! In cloud mode the native side itself refuses everything that would go around the cloud's access
//! rules: the SQLite plugin is not loaded, and the commands below `require_local` return an error.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

/// Set for the restart after a switch, so the window shows even if this run started at login.
pub const SHOW_ENV: &str = "NUDGE_SHOW_WINDOW";

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StorageMode {
    Local,
    Cloud,
}

impl StorageMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Cloud => "cloud",
        }
    }
}

#[derive(Serialize, Deserialize)]
struct ModeFile {
    mode: StorageMode,
}

/// No file: never switched, so local. A file that cannot be read or understood counts as cloud:
/// someone who chose the cloud must see its sign-in screen, never quietly this Mac's tasks.
/// That is None here, so the page can also say why.
pub fn read_checked(path: &Path) -> Option<StorageMode> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<ModeFile>(&text).ok().map(|file| file.mode),
        Err(error) if error.kind() == ErrorKind::NotFound => Some(StorageMode::Local),
        Err(_) => None,
    }
}

pub fn write(path: &Path, mode: StorageMode) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string(&ModeFile { mode }).map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, text).and_then(|()| fs::rename(&temp, path)).map_err(|e| format!("Could not save the choice: {e}"))
}

/// The mode of this run.
pub struct Storage {
    pub mode: StorageMode,
    pub path: PathBuf,
}

pub fn is_cloud<R: Runtime>(app: &AppHandle<R>) -> bool {
    // Not known yet counts as cloud: refuse rather than reach for this Mac's data.
    app.try_state::<Storage>().is_none_or(|s| s.mode == StorageMode::Cloud)
}

/// For commands that read or write this Mac's own data, or run tools on it.
pub fn require_local<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if is_cloud(app) {
        return Err("This is not available while Nudge uses the cloud.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The mode the app starts in (lib.rs).
    fn read(path: &Path) -> StorageMode {
        read_checked(path).unwrap_or(StorageMode::Cloud)
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("nudge-mode-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("storage-mode.json")
    }

    #[test]
    fn starts_local_and_remembers_a_switch() {
        let path = temp("switch");
        assert_eq!(read(&path), StorageMode::Local);
        write(&path, StorageMode::Cloud).unwrap();
        assert_eq!(read(&path), StorageMode::Cloud);
        write(&path, StorageMode::Local).unwrap();
        assert_eq!(read(&path), StorageMode::Local);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_damaged_choice_never_opens_this_macs_data() {
        let path = temp("damaged");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for text in ["", "{", "{\"mode\":\"LOCAL\"}", "{\"mode\":\"other\"}", "null"] {
            fs::write(&path, text).unwrap();
            assert_eq!(read(&path), StorageMode::Cloud, "{text:?}");
        }
        // Exists but is not a readable file.
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert_eq!(read(&path), StorageMode::Cloud);
        assert_eq!(read_checked(&path), None);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_choice_macos_will_not_let_us_read_is_reported_and_can_be_made_again() {
        use std::os::unix::fs::PermissionsExt;
        let path = temp("denied");
        write(&path, StorageMode::Local).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        assert_eq!((read_checked(&path), read(&path)), (None, StorageMode::Cloud));
        write(&path, StorageMode::Local).unwrap();
        assert_eq!(read_checked(&path), Some(StorageMode::Local));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
