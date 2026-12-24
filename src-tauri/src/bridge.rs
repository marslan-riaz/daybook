//! Local task bridge: a file inbox a local assistant uses to create Office tasks and read
//! their status (scripts/daybook-bridge.mjs is the client).
//!
//! ```text
//! <app data>/bridge/requests/<uuid>.json    written by the client (temp file + rename)
//! <app data>/bridge/responses/<uuid>.json   written here (temp file + rename)
//! <app data>/bridge/rejected/               request files whose name is not a UUID
//! ```
//!
//! This side only moves files: it checks names, size and that the body is JSON, then hands the
//! request to the frontend (`bridge-request` event), which validates it and applies it through
//! the task store's rules and repositories (src/stores/bridge.ts). No network port, and nothing
//! here touches SQLite. A background thread polls, so requests are answered while the window is
//! hidden in the menu bar.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const REQUEST_EVENT: &str = "bridge-request";
const MAX_REQUEST_BYTES: u64 = 64 * 1024;
const POLL_EVERY: Duration = Duration::from_millis(500);
/// A request not answered this long after it was handed over is handed over again
/// (e.g. the frontend was still loading).
const REDELIVER_AFTER: Duration = Duration::from_secs(10);
/// A file that is not valid JSON is left alone this long, in case a client writes in place
/// instead of renaming; after that it is answered as malformed.
const SETTLE_FOR: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxRequest {
    pub request_id: String,
    pub body: String,
}

#[derive(Debug, PartialEq)]
pub enum Scanned {
    /// Well-formed JSON, ready for the frontend.
    Ready(InboxRequest),
    /// Answered here with an error response; the request file is removed.
    Rejected { request_id: String, code: &'static str, message: String },
    /// The file name is not `<uuid>.json`; moved to `rejected/`.
    BadName(String),
}

pub fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => *b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

pub struct Paths {
    pub requests: PathBuf,
    pub responses: PathBuf,
    pub rejected: PathBuf,
}

impl Paths {
    pub fn new(root: &Path) -> Self {
        Self {
            requests: root.join("requests"),
            responses: root.join("responses"),
            rejected: root.join("rejected"),
        }
    }

    pub fn create(&self) -> std::io::Result<()> {
        for dir in [&self.requests, &self.responses, &self.rejected] {
            fs::create_dir_all(dir)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
            }
        }
        Ok(())
    }
}

/// Lists the complete requests in the inbox. Temp files (leading dot) and other extensions
/// are ignored, so a request is only seen once its writer has renamed it into place.
pub fn scan(paths: &Paths, now: SystemTime) -> Vec<Scanned> {
    let Ok(entries) = fs::read_dir(&paths.requests) else { return Vec::new() };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || !name.ends_with(".json") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let stem = &name[..name.len() - ".json".len()];
        if !is_uuid(stem) {
            found.push(Scanned::BadName(name));
            continue;
        }
        let request_id = stem.to_ascii_lowercase();
        if meta.len() > MAX_REQUEST_BYTES {
            found.push(Scanned::Rejected {
                request_id,
                code: "invalid_request",
                message: format!("The request is larger than {} KiB.", MAX_REQUEST_BYTES / 1024),
            });
            continue;
        }
        let Ok(bytes) = fs::read(entry.path()) else { continue };
        let parsed = String::from_utf8(bytes)
            .ok()
            .filter(|text| serde_json::from_str::<serde_json::Value>(text).is_ok());
        match parsed {
            Some(body) => found.push(Scanned::Ready(InboxRequest { request_id, body })),
            None => {
                let settling = meta
                    .modified()
                    .ok()
                    .and_then(|m| now.duration_since(m).ok())
                    .is_some_and(|age| age < SETTLE_FOR);
                if !settling {
                    found.push(Scanned::Rejected {
                        request_id,
                        code: "malformed_json",
                        message: "The request is not valid UTF-8 JSON.".into(),
                    });
                }
            }
        }
    }
    found
}

/// Writes `contents` to `path` through a temp file in the same folder and a rename, so a
/// reader never sees a partial file.
pub fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no parent folder"))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("response");
    let temp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    {
        let mut file = fs::File::create(&temp)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
    }
    fs::rename(&temp, path).inspect_err(|_| {
        let _ = fs::remove_file(&temp);
    })
}

fn find_request(paths: &Paths, request_id: &str) -> Option<PathBuf> {
    // The client may have written the id in upper case; match without case.
    fs::read_dir(&paths.requests).ok()?.flatten().map(|e| e.path()).find(|p| {
        p.file_stem().and_then(|s| s.to_str()).is_some_and(|s| s.eq_ignore_ascii_case(request_id))
            && p.extension().is_some_and(|e| e == "json")
    })
}

/// Writes the response for `request_id`, then removes the request file if it still holds
/// `body` (one replaced meanwhile stays, to be processed on its own).
pub fn respond(paths: &Paths, request_id: &str, body: Option<&str>, response: &str) -> Result<(), String> {
    if !is_uuid(request_id) {
        return Err("Invalid request id".into());
    }
    serde_json::from_str::<serde_json::Value>(response).map_err(|_| "The response is not JSON".to_string())?;
    let id = request_id.to_ascii_lowercase();
    write_atomic(&paths.responses.join(format!("{id}.json")), response).map_err(|e| e.to_string())?;
    if let Some(path) = find_request(paths, &id) {
        let unchanged = match body {
            Some(body) => fs::read_to_string(&path).is_ok_and(|current| current == body),
            None => true,
        };
        if unchanged {
            fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn error_response(request_id: &str, code: &str, message: &str) -> String {
    serde_json::json!({
        "version": 1,
        "id": request_id,
        "ok": false,
        "error": { "code": code, "message": message },
    })
    .to_string()
}

/// In cloud mode a well-formed request is answered here and never reaches the app.
fn refused(item: Scanned) -> Scanned {
    match item {
        Scanned::Ready(InboxRequest { request_id, .. }) => Scanned::Rejected {
            request_id,
            code: "cloud_mode",
            message: "Nudge is using the cloud on this Mac, so the local task bridge is off.".into(),
        },
        other => other,
    }
}

pub struct Bridge {
    paths: Paths,
    /// Request id -> when it was last handed to the frontend.
    delivered: Mutex<HashMap<String, Instant>>,
    /// Cloud mode: a local tool has no cloud account, so every request is answered with an error.
    refuse: bool,
}

impl Bridge {
    pub fn new(root: &Path, refuse: bool) -> Self {
        let paths = Paths::new(root);
        if let Err(error) = paths.create() {
            eprintln!("Task bridge: could not create {}: {error}", root.display());
        }
        Self { paths, delivered: Mutex::new(HashMap::new()), refuse }
    }

    /// The frontend just started listening: hand over everything waiting on the next poll.
    pub fn listening(&self) {
        self.delivered.lock().unwrap().clear();
    }

    pub fn respond(&self, request_id: &str, body: &str, response: &str) -> Result<(), String> {
        respond(&self.paths, request_id, Some(body), response)?;
        self.delivered.lock().unwrap().remove(&request_id.to_ascii_lowercase());
        Ok(())
    }

    fn poll<R: Runtime>(&self, app: &AppHandle<R>) {
        let mut delivered = self.delivered.lock().unwrap();
        let mut waiting = Vec::new();
        for item in scan(&self.paths, SystemTime::now()) {
            let item = if self.refuse { refused(item) } else { item };
            match item {
                Scanned::Ready(request) => {
                    waiting.push(request.request_id.clone());
                    let due = delivered.get(&request.request_id).is_none_or(|at| at.elapsed() >= REDELIVER_AFTER);
                    if due && app.emit(REQUEST_EVENT, &request).is_ok() {
                        delivered.insert(request.request_id, Instant::now());
                    }
                }
                Scanned::Rejected { request_id, code, message } => {
                    if let Err(error) = respond(&self.paths, &request_id, None, &error_response(&request_id, code, &message)) {
                        eprintln!("Task bridge: could not answer {request_id}: {error}");
                    }
                }
                Scanned::BadName(name) => {
                    let _ = fs::rename(self.paths.requests.join(&name), self.paths.rejected.join(&name));
                }
            }
        }
        delivered.retain(|id, _| waiting.contains(id));
    }
}

pub fn root(app: &AppHandle<impl Runtime>) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("bridge"))
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || loop {
        app.state::<Bridge>().poll(&app);
        thread::sleep(POLL_EVERY);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b6f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b";

    #[test]
    fn cloud_mode_refuses_well_formed_requests() {
        let ready = Scanned::Ready(InboxRequest { request_id: ID.into(), body: "{}".into() });
        assert!(matches!(refused(ready), Scanned::Rejected { code: "cloud_mode", .. }));
        assert_eq!(refused(Scanned::BadName("x.json".into())), Scanned::BadName("x.json".into()));
    }

    fn temp_paths(name: &str) -> (PathBuf, Paths) {
        let root = std::env::temp_dir().join(format!("daybook-bridge-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let paths = Paths::new(&root);
        paths.create().unwrap();
        (root, paths)
    }

    fn later() -> SystemTime {
        SystemTime::now() + Duration::from_secs(60)
    }

    #[test]
    fn recognises_uuids() {
        assert!(is_uuid(ID));
        assert!(is_uuid(&ID.to_uppercase()));
        assert!(!is_uuid("not-a-uuid"));
        assert!(!is_uuid("0b6f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5"));
        assert!(!is_uuid("../../../../etc/passwd-0000-0000-000000"));
    }

    #[test]
    fn ignores_temp_files_and_reads_complete_requests() {
        let (root, paths) = temp_paths("scan");
        fs::write(paths.requests.join(format!(".{ID}.json.tmp")), "{\"partial\":").unwrap();
        fs::write(paths.requests.join("notes.txt"), "hello").unwrap();
        assert!(scan(&paths, later()).is_empty());
        fs::write(paths.requests.join(format!("{ID}.json")), "{\"version\":1}").unwrap();
        assert_eq!(
            scan(&paths, later()),
            vec![Scanned::Ready(InboxRequest { request_id: ID.into(), body: "{\"version\":1}".into() })]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn malformed_json_waits_to_settle_then_is_rejected() {
        let (root, paths) = temp_paths("malformed");
        fs::write(paths.requests.join(format!("{ID}.json")), "{\"version\": 1,").unwrap();
        // Just written: maybe still being written in place.
        assert!(scan(&paths, SystemTime::now()).is_empty());
        let found = scan(&paths, later());
        assert!(matches!(&found[..], [Scanned::Rejected { code: "malformed_json", .. }]));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn oversized_and_badly_named_requests_are_set_aside() {
        let (root, paths) = temp_paths("oversized");
        fs::write(paths.requests.join(format!("{ID}.json")), "x".repeat(MAX_REQUEST_BYTES as usize + 1)).unwrap();
        fs::write(paths.requests.join("whatever.json"), "{}").unwrap();
        let mut found = scan(&paths, later());
        found.sort_by_key(|s| matches!(s, Scanned::BadName(_)));
        assert!(matches!(&found[0], Scanned::Rejected { code: "invalid_request", .. }));
        assert_eq!(found[1], Scanned::BadName("whatever.json".into()));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn respond_writes_the_response_and_removes_only_the_answered_request() {
        let (root, paths) = temp_paths("respond");
        let request = paths.requests.join(format!("{ID}.json"));
        fs::write(&request, "{\"a\":1}").unwrap();
        // The request was replaced after it was read: the response is written, the new request stays.
        respond(&paths, ID, Some("{\"a\":0}"), "{\"ok\":true}").unwrap();
        assert!(request.exists());
        respond(&paths, ID, Some("{\"a\":1}"), "{\"ok\":true}").unwrap();
        assert!(!request.exists());
        assert_eq!(fs::read_to_string(paths.responses.join(format!("{ID}.json"))).unwrap(), "{\"ok\":true}");
        // No temp files left behind.
        assert_eq!(fs::read_dir(&paths.responses).unwrap().count(), 1);
        assert!(respond(&paths, "../escape", None, "{}").is_err());
        assert!(respond(&paths, ID, None, "not json").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn error_responses_are_json() {
        let text = error_response(ID, "malformed_json", "bad \"quote\"");
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"]["message"], "bad \"quote\"");
    }
}
