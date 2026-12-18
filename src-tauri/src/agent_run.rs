//! "Run Claude once": one manual, real agent run for an Agents ticket.
//!
//! The frontend shows the ticket, the billing repo path and the exact base revision from
//! `preflight`, and only on the user's confirmation calls `run_once`, which:
//! 1. checks the folder again (never Nudge itself, must be the configured billing repo, the
//!    repo root, and HEAD still at the confirmed revision);
//! 2. makes a disposable, detached Git worktree at that revision in the temp folder (no
//!    branch, so there is nothing to push or merge);
//! 3. runs the launcher once there, with a cleaned environment, the prompt on stdin and a
//!    timeout that kills the whole process group;
//! 4. stages everything in the worktree and captures the diff against the base (the full diff
//!    is saved next to the app data; a preview is returned);
//! 5. removes the worktree, whatever happened.
//!
//! No retries, commits, pushes or merges happen here. The real launcher is Claude Code in
//! print mode with file tools only (no Bash, web or sub-agents) and the billing repo's own
//! settings and hooks ignored. Tests use a fake launcher (a shell script).

use std::fs;
use std::io::{Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

/// The diff preview returned to the app (the full diff is saved to a file).
const DIFF_PREVIEW_CHARS: usize = 12_000;
/// Keep at most this much of the launcher's output.
const OUTPUT_CAP_BYTES: usize = 200_000;
pub const MAX_TIMEOUT_SECS: u64 = 60 * 60;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preflight {
    /// Canonical path of the repo root.
    pub repo_path: String,
    /// Full SHA of HEAD: the exact revision the worktree will start from.
    pub base_revision: String,
    /// Checked-out branch, if any.
    pub branch: Option<String>,
    /// Subject of the base commit.
    pub subject: String,
    /// The working folder has uncommitted changes. They are NOT part of the run.
    pub has_uncommitted_changes: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunOutcome {
    /// "diff" | "no_changes" | "blocked" | "timeout" | "failed"
    pub kind: String,
    /// The agent's final message (or an error).
    pub message: String,
    pub diff_stat: String,
    pub diff_preview: String,
    pub diff_truncated: bool,
    /// Where the full diff was saved, when there is one.
    pub diff_path: Option<String>,
    pub exit_code: Option<i32>,
    pub duration_secs: u64,
    pub worktree_removed: bool,
}

/// What to run inside the worktree. The prompt goes to its stdin.
#[derive(Clone, Debug)]
pub struct Launcher {
    pub program: PathBuf,
    pub args: Vec<String>,
}

/// Claude Code, once, in print mode, restricted to reading and editing files in its folder.
pub fn claude_launcher(program: PathBuf) -> Launcher {
    let args = [
        "-p",
        "--output-format",
        "json",
        // Edits inside the worktree are accepted; any other tool that needs permission is denied.
        "--permission-mode",
        "acceptEdits",
        "--allowedTools",
        "Read",
        "Glob",
        "Grep",
        "Edit",
        "Write",
        "--disallowedTools",
        "Bash",
        "WebFetch",
        "WebSearch",
        "Task",
        "Agent",
        "NotebookEdit",
        // Ignore the billing repo's own settings and hooks; use no MCP servers.
        "--setting-sources",
        "user",
        "--strict-mcp-config",
        "--no-session-persistence",
    ];
    Launcher { program, args: args.iter().map(|a| a.to_string()).collect() }
}

/// Finds the `claude` executable. Apps opened from Finder get a minimal PATH, so the usual
/// install locations are checked as well.
pub fn find_claude() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let mut candidates: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).map(|d| d.join("claude")).collect())
        .unwrap_or_default();
    candidates.extend([
        home.join(".local/bin/claude"),
        home.join(".claude/local/claude"),
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
    ]);
    candidates.into_iter().find(|p| p.is_file())
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Could not run git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// True for Nudge's own source folder: it must never be handed to an agent run.
pub fn is_nudge_repo(path: &Path) -> bool {
    let own_source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().and_then(|p| p.canonicalize().ok());
    if own_source.as_deref() == Some(path) {
        return true;
    }
    fs::read_to_string(path.join("src-tauri/tauri.conf.json")).is_ok_and(|conf| conf.contains("\"com.daybook.app\""))
}

fn canonical(path: &str, what: &str) -> Result<PathBuf, String> {
    if path.trim().is_empty() {
        return Err(format!("No {what} is set."));
    }
    Path::new(path).canonicalize().map_err(|_| format!("The {what} {path} does not exist."))
}

/// Checks the folder the user selected and reads the revision a run would start from.
/// Refuses Nudge itself, any folder other than the configured billing repo, and anything
/// that is not the root of a Git repository with at least one commit.
pub fn preflight(selected: &str, configured: &str) -> Result<Preflight, String> {
    let selected_path = canonical(selected, "selected folder")?;
    if is_nudge_repo(&selected_path) {
        return Err(format!("{} is Nudge itself. Choose the billing repo.", selected_path.display()));
    }
    let configured_path = canonical(configured, "configured billing repo")?;
    if is_nudge_repo(&configured_path) {
        return Err("The configured billing repo is Nudge itself. Change it in Settings.".into());
    }
    if selected_path != configured_path {
        return Err(format!(
            "{} is not the configured billing repo ({}).",
            selected_path.display(),
            configured_path.display()
        ));
    }
    let top = git(&selected_path, &["rev-parse", "--show-toplevel"]).map_err(|_| format!("{} is not a Git repository.", selected_path.display()))?;
    if Path::new(&top).canonicalize().ok().as_deref() != Some(selected_path.as_path()) {
        return Err(format!("Choose the repository's top folder ({top}), not a folder inside it."));
    }
    let base_revision = git(&selected_path, &["rev-parse", "--verify", "HEAD^{commit}"]).map_err(|_| "The repository has no commits yet.".to_string())?;
    let branch = git(&selected_path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty());
    let subject = git(&selected_path, &["log", "-1", "--format=%s", &base_revision]).unwrap_or_default();
    let has_uncommitted_changes = !git(&selected_path, &["status", "--porcelain"]).unwrap_or_default().is_empty();
    Ok(Preflight {
        repo_path: selected_path.to_string_lossy().into_owned(),
        base_revision,
        branch,
        subject,
        has_uncommitted_changes,
    })
}

pub struct RunRequest<'a> {
    pub run_id: &'a str,
    pub selected: &'a str,
    pub configured: &'a str,
    /// The revision the user confirmed; the run is refused if HEAD moved since.
    pub expected_base: &'a str,
    pub prompt: &'a str,
    pub timeout: Duration,
    pub launcher: Launcher,
    /// Where the full diff is saved.
    pub diffs_dir: &'a Path,
    /// Parent of the disposable worktree.
    pub work_root: &'a Path,
}

pub(crate) fn is_safe_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Removes the worktree when dropped, so it never outlives the run.
pub(crate) struct WorktreeGuard {
    pub(crate) repo: PathBuf,
    pub(crate) path: PathBuf,
}

impl WorktreeGuard {
    pub(crate) fn remove(&self) -> bool {
        let _ = git(&self.repo, &["worktree", "remove", "--force", &self.path.to_string_lossy()]);
        let _ = fs::remove_dir_all(&self.path);
        let _ = git(&self.repo, &["worktree", "prune"]);
        !self.path.exists()
    }
}

impl Drop for WorktreeGuard {
    fn drop(&mut self) {
        self.remove();
    }
}

pub(crate) fn read_capped(mut source: impl Read + Send + 'static) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        while let Ok(n) = source.read(&mut chunk) {
            if n == 0 {
                break;
            }
            if buf.len() < OUTPUT_CAP_BYTES {
                buf.extend_from_slice(&chunk[..n.min(OUTPUT_CAP_BYTES - buf.len())]);
            }
        }
        String::from_utf8_lossy(&buf).into_owned()
    })
}

/// The agent's final text: Claude's JSON `result` when present, otherwise the raw output.
pub(crate) fn final_message(stdout: &str, stderr: &str) -> String {
    let parsed = serde_json::from_str::<serde_json::Value>(stdout.trim()).ok();
    let text = parsed
        .as_ref()
        .and_then(|v| v.get("result"))
        .and_then(|r| r.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| stdout.trim().to_string());
    if text.is_empty() {
        stderr.trim().chars().take(2000).collect()
    } else {
        text.chars().take(4000).collect()
    }
}

pub fn run_once(req: RunRequest) -> Result<RunOutcome, String> {
    if !is_safe_id(req.run_id) {
        return Err("Invalid run id.".into());
    }
    let started = Instant::now();
    // Check the folder again: it may have changed since the confirmation dialog.
    let checked = preflight(req.selected, req.configured)?;
    if checked.base_revision != req.expected_base {
        return Err(format!(
            "The billing repo moved from {} to {} since you confirmed. Check it and start again.",
            short(req.expected_base),
            short(&checked.base_revision)
        ));
    }
    let repo = PathBuf::from(&checked.repo_path);

    fs::create_dir_all(req.work_root).map_err(|e| e.to_string())?;
    let worktree = req.work_root.join(format!("nudge-run-{}", req.run_id));
    if worktree.exists() {
        return Err("A worktree for this run already exists.".into());
    }
    git(&repo, &["worktree", "add", "--detach", &worktree.to_string_lossy(), &checked.base_revision])
        .map_err(|e| format!("Could not create the worktree: {e}"))?;
    let guard = WorktreeGuard { repo: repo.clone(), path: worktree.clone() };

    // A clean environment: enough for the agent to run and sign in, nothing that helps it push.
    let mut command = Command::new(&req.launcher.program);
    command
        .args(&req.launcher.args)
        .current_dir(&worktree)
        .env_clear()
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("NUDGE_RUN_ID", req.run_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    for key in ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "PATH"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command.spawn().map_err(|e| format!("Could not start {}: {e}", req.launcher.program.display()))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(req.prompt.as_bytes());
    }
    let stdout = read_capped(child.stdout.take().expect("piped"));
    let stderr = read_capped(child.stderr.take().expect("piped"));

    let mut timed_out = false;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break Some(status);
        }
        if started.elapsed() >= req.timeout {
            timed_out = true;
            // The launcher may have started children: end the whole group.
            let _ = Command::new("/bin/kill").args(["-KILL", &format!("-{}", child.id())]).status();
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        thread::sleep(Duration::from_millis(100));
    };
    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();

    // Everything the agent changed, new files included, against the base revision.
    git(&worktree, &["add", "-A"]).map_err(|e| format!("Could not read the changes: {e}"))?;
    let diff = git(&worktree, &["diff", "--cached", "--no-color", "--binary", &checked.base_revision]).unwrap_or_default();
    let diff_stat = git(&worktree, &["diff", "--cached", "--no-color", "--stat", &checked.base_revision]).unwrap_or_default();
    let worktree_removed = guard.remove();
    drop(guard);

    let diff_path = if diff.is_empty() {
        None
    } else {
        fs::create_dir_all(req.diffs_dir).map_err(|e| e.to_string())?;
        let path = req.diffs_dir.join(format!("{}.diff", req.run_id));
        fs::write(&path, format!("{diff}\n")).map_err(|e| format!("Could not save the diff: {e}"))?;
        Some(path.to_string_lossy().into_owned())
    };
    let diff_truncated = diff.chars().count() > DIFF_PREVIEW_CHARS;
    let diff_preview: String = diff.chars().take(DIFF_PREVIEW_CHARS).collect();
    let message = final_message(&stdout, &stderr);
    let exit_code = status.and_then(|s| s.code());
    let succeeded = status.is_some_and(|s| s.success());
    let blocked = message.trim_start().to_ascii_uppercase().starts_with("BLOCKED");

    let kind = if timed_out {
        "timeout"
    } else if !succeeded {
        "failed"
    } else if blocked {
        "blocked"
    } else if diff.is_empty() {
        "no_changes"
    } else {
        "diff"
    };
    let message = if timed_out {
        format!("Stopped after {} s (timeout). {}", req.timeout.as_secs(), message).trim().to_string()
    } else {
        message
    };
    Ok(RunOutcome {
        kind: kind.into(),
        message,
        diff_stat,
        diff_preview,
        diff_truncated,
        diff_path,
        exit_code,
        duration_secs: started.elapsed().as_secs(),
        worktree_removed,
    })
}

pub(crate) fn short(sha: &str) -> &str {
    &sha[..sha.len().min(12)]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A throwaway Git repo with one commit, in the temp folder.
    fn temp_repo(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("nudge-agent-run-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
        ] {
            git(&root, &args).unwrap();
        }
        fs::write(root.join("invoice.txt"), "total = round(amount)\n").unwrap();
        git(&root, &["add", "-A"]).unwrap();
        git(&root, &["commit", "-q", "-m", "Initial billing code"]).unwrap();
        root.canonicalize().unwrap()
    }

    fn fake(script: &str) -> Launcher {
        Launcher { program: PathBuf::from("/bin/sh"), args: vec!["-c".into(), script.into()] }
    }

    fn request<'a>(repo: &'a str, base: &'a str, launcher: Launcher, scratch: &'a Path, timeout_secs: u64) -> RunRequest<'a> {
        RunRequest {
            run_id: "0b6f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
            selected: repo,
            configured: repo,
            expected_base: base,
            prompt: "Fix the invoice rounding.",
            timeout: Duration::from_secs(timeout_secs),
            launcher,
            diffs_dir: scratch,
            work_root: scratch,
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("nudge-agent-run-scratch-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn branches(repo: &Path) -> String {
        git(repo, &["branch", "--list"]).unwrap()
    }

    #[test]
    fn refuses_a_folder_that_is_not_the_configured_billing_repo() {
        // Regression: the wrong folder must never get as far as a run.
        let billing = temp_repo("wrong-billing");
        let other = temp_repo("wrong-other");
        let err = preflight(&other.to_string_lossy(), &billing.to_string_lossy()).unwrap_err();
        assert!(err.contains("is not the configured billing repo"), "{err}");
        // run_once checks again, so it refuses too, before creating anything.
        let base = git(&other, &["rev-parse", "HEAD"]).unwrap();
        let dir = scratch("wrong");
        let marker = dir.join("launched");
        let mut req = request("", &base, fake(&format!("touch {}", marker.display())), &dir, 5);
        let other_s = other.to_string_lossy().into_owned();
        let billing_s = billing.to_string_lossy().into_owned();
        req.selected = &other_s;
        req.configured = &billing_s;
        assert!(run_once(req).unwrap_err().contains("is not the configured billing repo"));
        assert!(!marker.exists(), "the launcher must not run");
        assert_eq!(git(&other, &["worktree", "list"]).unwrap().lines().count(), 1);
        for p in [billing, other, dir] {
            fs::remove_dir_all(p).unwrap();
        }
    }

    #[test]
    fn refuses_nudge_itself_even_when_configured() {
        let nudge_like = temp_repo("nudge");
        fs::create_dir_all(nudge_like.join("src-tauri")).unwrap();
        fs::write(nudge_like.join("src-tauri/tauri.conf.json"), r#"{ "identifier": "com.daybook.app" }"#).unwrap();
        let path = nudge_like.to_string_lossy().into_owned();
        assert!(preflight(&path, &path).unwrap_err().contains("is Nudge itself"));
        // Nudge's real source folder too.
        let own = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_string_lossy().into_owned();
        assert!(preflight(&own, &own).unwrap_err().contains("is Nudge itself"));
        fs::remove_dir_all(nudge_like).unwrap();
    }

    #[test]
    fn refuses_non_repos_subfolders_and_missing_paths() {
        let repo = temp_repo("shapes");
        let sub = repo.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let sub_s = sub.to_string_lossy().into_owned();
        assert!(preflight(&sub_s, &sub_s).unwrap_err().contains("top folder"));
        let plain = scratch("plain");
        let plain_s = plain.to_string_lossy().into_owned();
        assert!(preflight(&plain_s, &plain_s).unwrap_err().contains("not a Git repository"));
        assert!(preflight("/no/such/folder", "/no/such/folder").unwrap_err().contains("does not exist"));
        assert!(preflight("", "").unwrap_err().contains("No selected folder"));
        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(plain).unwrap();
    }

    #[test]
    fn preflight_reports_the_exact_base_revision() {
        let repo = temp_repo("preflight");
        let path = repo.to_string_lossy().into_owned();
        let p = preflight(&path, &format!("{path}/")).unwrap();
        assert_eq!(p.base_revision, git(&repo, &["rev-parse", "HEAD"]).unwrap());
        assert_eq!(p.base_revision.len(), 40);
        assert_eq!(p.branch.as_deref(), Some("main"));
        assert_eq!(p.subject, "Initial billing code");
        assert!(!p.has_uncommitted_changes);
        fs::write(repo.join("scratch.txt"), "x").unwrap();
        assert!(preflight(&path, &path).unwrap().has_uncommitted_changes);
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn records_the_diff_from_a_disposable_worktree_and_leaves_the_repo_alone() {
        let repo = temp_repo("diff");
        let path = repo.to_string_lossy().into_owned();
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        let dir = scratch("diff");
        // The fake agent edits a file, adds one, and checks it got the prompt and a clean env.
        let script = r#"read prompt; echo "total = round(amount, 2)" > invoice.txt; echo "$prompt" > PROMPT.txt;
            env | sort | cut -d= -f1 > ENV.txt; printf '{"result":"Rounded to cents."}'"#;
        let out = run_once(request(&path, &base, fake(script), &dir, 20)).unwrap();
        assert_eq!(out.kind, "diff");
        assert_eq!(out.message, "Rounded to cents.");
        assert!(out.diff_preview.contains("+total = round(amount, 2)"));
        assert!(out.diff_preview.contains("+Fix the invoice rounding."));
        assert!(out.diff_stat.contains("invoice.txt"));
        assert!(!out.diff_preview.contains("SSH_AUTH_SOCK"));
        assert!(out.worktree_removed);
        let saved = fs::read_to_string(out.diff_path.unwrap()).unwrap();
        assert!(saved.contains("+total = round(amount, 2)"));
        // The billing repo itself: same HEAD, clean, no new branch, no worktree left.
        assert_eq!(git(&repo, &["rev-parse", "HEAD"]).unwrap(), base);
        assert_eq!(git(&repo, &["status", "--porcelain"]).unwrap(), "");
        assert_eq!(branches(&repo).trim(), "* main");
        assert_eq!(git(&repo, &["worktree", "list"]).unwrap().lines().count(), 1);
        assert_eq!(fs::read_to_string(repo.join("invoice.txt")).unwrap(), "total = round(amount)\n");
        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn records_a_blocker_when_the_agent_cannot_do_it() {
        let repo = temp_repo("blocked");
        let path = repo.to_string_lossy().into_owned();
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        let dir = scratch("blocked");
        let out = run_once(request(&path, &base, fake(r#"cat > /dev/null; printf '{"result":"BLOCKED: the rounding rules are not specified."}'"#), &dir, 20)).unwrap();
        assert_eq!(out.kind, "blocked");
        assert!(out.message.contains("rounding rules"));
        assert!(out.diff_path.is_none());
        assert!(out.worktree_removed);
        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn stops_a_run_at_the_timeout_and_cleans_up() {
        let repo = temp_repo("timeout");
        let path = repo.to_string_lossy().into_owned();
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        let dir = scratch("timeout");
        let started = Instant::now();
        // The child shell keeps running in the background; the whole group must be killed.
        let out = run_once(request(&path, &base, fake("cat > /dev/null; sleep 30 & sleep 30"), &dir, 1)).unwrap();
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!(out.kind, "timeout");
        assert!(out.message.contains("timeout"));
        assert!(out.worktree_removed);
        assert_eq!(git(&repo, &["worktree", "list"]).unwrap().lines().count(), 1);
        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_when_the_repo_moved_since_confirmation_and_reports_failures() {
        let repo = temp_repo("moved");
        let path = repo.to_string_lossy().into_owned();
        let old_base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        fs::write(repo.join("invoice.txt"), "changed\n").unwrap();
        git(&repo, &["commit", "-qam", "Another commit"]).unwrap();
        let dir = scratch("moved");
        assert!(run_once(request(&path, &old_base, fake("true"), &dir, 5)).unwrap_err().contains("moved"));
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        let out = run_once(request(&path, &base, fake("cat > /dev/null; echo 'not signed in' >&2; exit 3"), &dir, 5)).unwrap();
        assert_eq!(out.kind, "failed");
        assert_eq!(out.exit_code, Some(3));
        assert!(out.message.contains("not signed in"));
        fs::remove_dir_all(repo).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_real_launcher_is_restricted() {
        let l = claude_launcher(PathBuf::from("claude"));
        let args = l.args.join(" ");
        assert!(args.starts_with("-p "));
        assert!(args.contains("--permission-mode acceptEdits"));
        assert!(args.contains("--allowedTools Read Glob Grep Edit Write --disallowedTools Bash WebFetch WebSearch Task Agent NotebookEdit"));
        assert!(args.contains("--setting-sources user"));
        assert!(args.contains("--strict-mcp-config"));
        assert!(!args.contains("dangerously") && !args.contains("bypassPermissions"));
    }
}
