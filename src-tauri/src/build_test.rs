//! Build and test: one user-confirmed local run where a builder (Claude) proposes a change and a
//! tester (Codex) builds and tests exactly that change. Extends "Run Claude once" (agent_run.rs)
//! and reuses its folder checks, worktree guard and launcher.
//!
//! The two roles are separate and replaceable: `build` takes any builder `Launcher`, `test` any
//! tester `Launcher`. The frontend calls them one after the other (src/stores/buildTest.ts) and
//! decides Verified / Failed / Blocked from what `test` observed, not from what the tester says.
//!
//! 1. `build`: disposable worktree A at the confirmed revision; the builder runs there; before A
//!    is removed, everything is staged (new files included), the exact tree id is recorded and the
//!    patch is saved to `<app data>/agent-runs/<run id>/` with a manifest (repo, base, tree).
//! 2. `test`: the manifest must match the confirmed repo, revision and tree. A fresh worktree B is
//!    made at the same revision, the saved patch is applied, and the result must be the very same
//!    tree before the tester starts (so the base commit is never tested by mistake). Afterwards it
//!    checks that HEAD did not move and that no proposed file was changed or deleted.
//!
//! Each agent runs under a macOS sandbox profile: the user's home folder (the main checkout
//! included) and /Volumes are unreadable and unwritable, except the agent's own checkout and the
//! tools' own config and cache folders. Nothing is committed, pushed or merged; nothing is retried.

use std::fs;
use std::io::Write;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::agent_run::{final_message, git, is_safe_id, preflight, read_capped, short, Launcher, WorktreeGuard};

/// The builder's patch shown in the app (the full patch is saved and given to the tester).
const PATCH_PREVIEW_CHARS: usize = 12_000;
/// Largest report the tester may write.
const MAX_REPORT_BYTES: u64 = 1024 * 1024;
/// Folder in the tester's checkout for Nudge's hand-off files; never counted as a change.
pub const HANDOFF_DIR: &str = ".nudge";

/// Where an agent may read and write: macOS `sandbox-exec` profile. Later rules win.
#[derive(Clone, Debug)]
pub struct SandboxPolicy {
    /// Read and write.
    pub checkout: PathBuf,
    /// Not readable or writable, unless listed below (the home folder, /Volumes, the main checkout).
    pub protected: Vec<PathBuf>,
    /// Readable and writable inside `protected` (the tools' own config and caches).
    pub tool_dirs: Vec<PathBuf>,
    /// Files whose name starts with one of these may be read and written (e.g. `~/.claude.json`).
    pub tool_file_prefixes: Vec<PathBuf>,
    /// Read only (e.g. the main repo's `.git`, which the worktree points to).
    pub read_only: Vec<PathBuf>,
    /// Private temp folder for the run.
    pub temp: PathBuf,
}

fn sb(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"")
}

fn sb_regex(path: &Path) -> String {
    let mut out = String::from("^");
    for c in path.to_string_lossy().chars() {
        if ".^$|?*+()[]{}\\/".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out.replace('"', "\\\"")
}

impl SandboxPolicy {
    pub fn profile(&self) -> String {
        let subpaths = |paths: &[PathBuf]| paths.iter().map(|p| format!("(subpath \"{}\")", sb(p))).collect::<Vec<_>>().join(" ");
        let mut rules = vec!["(version 1)".to_string(), "(allow default)".to_string()];
        if !self.protected.is_empty() {
            rules.push(format!("(deny file-read* file-write* {})", subpaths(&self.protected)));
        }
        if !self.read_only.is_empty() {
            rules.push(format!("(allow file-read* {})", subpaths(&self.read_only)));
        }
        if !self.tool_dirs.is_empty() {
            rules.push(format!("(allow file-read* file-write* {})", subpaths(&self.tool_dirs)));
        }
        for prefix in &self.tool_file_prefixes {
            rules.push(format!("(allow file-read* file-write* (regex #\"{}\"))", sb_regex(prefix)));
        }
        // Writes: nowhere but the checkout, the run's temp folder, tool folders and devices.
        rules.push("(deny file-write* (subpath \"/\"))".into());
        let mut writable = vec![self.checkout.clone(), self.temp.clone(), PathBuf::from("/dev")];
        writable.extend(self.tool_dirs.iter().cloned());
        rules.push(format!("(allow file-write* {})", subpaths(&writable)));
        for prefix in &self.tool_file_prefixes {
            rules.push(format!("(allow file-write* (regex #\"{}\"))", sb_regex(prefix)));
        }
        rules.push(format!("(allow file-read* file-write* (subpath \"{}\"))", sb(&self.checkout)));
        rules.join("\n")
    }
}

/// The real policy for an agent in `checkout`, a worktree of `repo`.
pub fn agent_policy(checkout: &Path, repo: &Path, temp: &Path) -> SandboxPolicy {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/Users"));
    let home = home.canonicalize().unwrap_or(home);
    let tool_dirs = [
        ".claude", ".codex", ".local", ".cache", ".config", ".npm", ".nvm", ".bun", ".volta", ".cargo", ".rustup",
        "Library/Caches", "Library/Logs", "Library/Preferences",
    ]
    .iter()
    .map(|d| home.join(d))
    .collect();
    SandboxPolicy {
        checkout: checkout.to_path_buf(),
        protected: vec![home.clone(), PathBuf::from("/Volumes"), repo.to_path_buf()],
        tool_dirs,
        tool_file_prefixes: vec![home.join(".claude.json")],
        read_only: vec![repo.join(".git")],
        temp: temp.to_path_buf(),
    }
}

/// How one agent run ended.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSummary {
    pub message: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub duration_secs: u64,
}

/// Runs `launcher` once in `checkout` with the prompt on stdin, a cleaned environment (no API
/// keys, ever), the sandbox, and a timeout that kills the whole process group.
pub fn launch(launcher: &Launcher, checkout: &Path, prompt: &str, timeout: Duration, policy: Option<&SandboxPolicy>) -> Result<LaunchSummary, String> {
    let started = Instant::now();
    let mut command = match policy {
        Some(policy) => {
            fs::create_dir_all(&policy.temp).map_err(|e| e.to_string())?;
            let profile = policy.temp.join("sandbox.sb");
            fs::write(&profile, policy.profile()).map_err(|e| e.to_string())?;
            let mut c = Command::new("/usr/bin/sandbox-exec");
            c.arg("-f").arg(&profile).arg(&launcher.program);
            c
        }
        None => Command::new(&launcher.program),
    };
    command
        .args(&launcher.args)
        .current_dir(checkout)
        .env_clear()
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    for key in ["HOME", "USER", "LOGNAME", "LANG"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    // Apps opened from Finder get a minimal PATH; tests need node, npm and friends.
    let home = std::env::var("HOME").unwrap_or_default();
    let path = std::env::var("PATH").unwrap_or_default();
    command.env("PATH", format!("{path}:/opt/homebrew/bin:/usr/local/bin:{home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"));
    if let Some(policy) = policy {
        command.env("TMPDIR", &policy.temp);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not start {}: {e}", launcher.program.display()))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes());
    }
    let stdout = read_capped(child.stdout.take().expect("piped"));
    let stderr = read_capped(child.stderr.take().expect("piped"));
    let mut timed_out = false;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break Some(status);
        }
        if started.elapsed() >= timeout {
            timed_out = true;
            let _ = Command::new("/bin/kill").args(["-KILL", &format!("-{}", child.id())]).status();
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        thread::sleep(Duration::from_millis(100));
    };
    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();
    let mut message = final_message(&stdout, &stderr);
    if timed_out {
        message = format!("Stopped after {} s (timeout). {message}", timeout.as_secs()).trim().to_string();
    }
    Ok(LaunchSummary { message, exit_code: status.and_then(|s| s.code()), timed_out, duration_secs: started.elapsed().as_secs() })
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    /// Git's status letter: A added, M modified, D deleted, R renamed, ...
    pub status: String,
    pub path: String,
}

/// What the builder proposed, frozen before its checkout was removed.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BuildSnapshot {
    pub run_id: String,
    pub repo_path: String,
    pub base_revision: String,
    /// Git tree id of the proposed state (base + every change, new files included).
    pub tree: String,
    /// True when the tree differs from the base revision's tree.
    pub has_changes: bool,
    pub files: Vec<FileChange>,
    pub patch_stat: String,
    pub patch_preview: String,
    pub patch_truncated: bool,
    /// The saved full patch.
    pub patch_path: Option<String>,
    pub builder: LaunchSummary,
    pub worktree_removed: bool,
}

/// Saved with the patch; the test phase only trusts this file.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    repo_path: String,
    base_revision: String,
    tree: String,
}

pub struct PhaseRequest<'a> {
    pub run_id: &'a str,
    pub selected: &'a str,
    pub configured: &'a str,
    pub expected_base: &'a str,
    pub prompt: &'a str,
    pub timeout: Duration,
    pub launcher: Launcher,
    /// `<app data>/agent-runs`: the patch and manifest go to `<runs_dir>/<run id>/`.
    pub runs_dir: &'a Path,
    /// Parent of the disposable worktrees.
    pub work_root: &'a Path,
    /// Turns the sandbox on (always on in the app; tests check both ways).
    pub sandboxed: bool,
}

fn checked_repo(req: &PhaseRequest) -> Result<PathBuf, String> {
    if !is_safe_id(req.run_id) {
        return Err("Invalid run id.".into());
    }
    let checked = preflight(req.selected, req.configured)?;
    if checked.base_revision != req.expected_base {
        return Err(format!(
            "The billing repo moved from {} to {} since you confirmed. Check it and start again.",
            short(req.expected_base),
            short(&checked.base_revision)
        ));
    }
    Ok(PathBuf::from(checked.repo_path))
}

fn add_worktree(repo: &Path, work_root: &Path, name: &str, base: &str) -> Result<WorktreeGuard, String> {
    fs::create_dir_all(work_root).map_err(|e| e.to_string())?;
    let path = work_root.canonicalize().map_err(|e| e.to_string())?.join(name);
    if path.exists() {
        return Err("A worktree for this run already exists.".into());
    }
    git(repo, &["worktree", "add", "--detach", &path.to_string_lossy(), base]).map_err(|e| format!("Could not create the worktree: {e}"))?;
    Ok(WorktreeGuard { repo: repo.to_path_buf(), path })
}

fn files_changed(dir: &Path, args: &[&str]) -> Vec<FileChange> {
    git(dir, args)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\t');
            let status = parts.next()?.chars().next()?.to_string();
            let path = parts.last()?.to_string();
            Some(FileChange { status, path })
        })
        .collect()
}

fn run_dir(runs_dir: &Path, run_id: &str) -> PathBuf {
    runs_dir.join(run_id)
}

/// Phase 1: the builder works on a disposable checkout; its exact changes are frozen and saved.
pub fn build(req: PhaseRequest) -> Result<BuildSnapshot, String> {
    let repo = checked_repo(&req)?;
    let guard = add_worktree(&repo, req.work_root, &format!("nudge-build-{}", req.run_id), req.expected_base)?;
    let temp = req.work_root.join(format!("nudge-build-{}-tmp", req.run_id));
    let policy = agent_policy(&guard.path, &repo, &temp);
    let builder = launch(&req.launcher, &guard.path, req.prompt, req.timeout, req.sandboxed.then_some(&policy));
    let _ = fs::remove_dir_all(&temp);
    let builder = builder?;

    // Freeze the proposal before the checkout goes: everything, new files included.
    git(&guard.path, &["add", "-A"]).map_err(|e| format!("Could not read the changes: {e}"))?;
    let tree = git(&guard.path, &["write-tree"]).map_err(|e| format!("Could not record the changes: {e}"))?;
    let base_tree = git(&guard.path, &["rev-parse", &format!("{}^{{tree}}", req.expected_base)])?;
    let patch = git(&guard.path, &["diff", "--cached", "--binary", "--no-color", "--full-index", req.expected_base]).unwrap_or_default();
    let patch_stat = git(&guard.path, &["diff", "--cached", "--no-color", "--stat", req.expected_base]).unwrap_or_default();
    let files = files_changed(&guard.path, &["diff", "--cached", "--name-status", req.expected_base]);
    let worktree_removed = guard.remove();
    drop(guard);

    let has_changes = tree != base_tree;
    let dir = run_dir(req.runs_dir, req.run_id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let patch_path = dir.join("proposed.patch");
    fs::write(&patch_path, if patch.is_empty() { String::new() } else { format!("{patch}\n") }).map_err(|e| format!("Could not save the patch: {e}"))?;
    let manifest = Manifest { repo_path: repo.to_string_lossy().into_owned(), base_revision: req.expected_base.into(), tree: tree.clone() };
    fs::write(dir.join("manifest.json"), serde_json::to_string_pretty(&manifest).unwrap_or_default()).map_err(|e| e.to_string())?;

    Ok(BuildSnapshot {
        run_id: req.run_id.into(),
        repo_path: manifest.repo_path,
        base_revision: manifest.base_revision,
        tree,
        has_changes,
        files,
        patch_stat,
        patch_truncated: patch.chars().count() > PATCH_PREVIEW_CHARS,
        patch_preview: patch.chars().take(PATCH_PREVIEW_CHARS).collect(),
        patch_path: has_changes.then(|| patch_path.to_string_lossy().into_owned()),
        builder,
        worktree_removed,
    })
}

/// What the test phase saw. Nudge decides the verdict from this (src/domain/buildTest.ts).
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TestObservation {
    pub repo_path: String,
    pub base_revision: String,
    /// The tree the tester's checkout had after the snapshot was applied.
    pub applied_tree: Option<String>,
    /// HEAD of the tester's checkout before and after the tester ran.
    pub head_before: String,
    pub head_after: Option<String>,
    /// Proposed files the tester changed, deleted or renamed (it must not).
    pub tampered: Vec<FileChange>,
    /// Files the tester added (build output, notes); listed as evidence.
    pub added: Vec<FileChange>,
    /// Why the tester was not started, when it was not.
    pub not_started: Option<String>,
    pub tester: Option<LaunchSummary>,
    /// The tester's `.nudge/test-report.json`, as written.
    pub report: Option<String>,
    pub worktree_removed: bool,
}

/// Phase 2: the tester builds and tests exactly the frozen proposal on a fresh checkout.
/// `expected_tree` is the tree the user's run produced in phase 1.
pub fn test(req: PhaseRequest, expected_tree: &str, ticket: &str) -> Result<TestObservation, String> {
    let repo = checked_repo(&req)?;
    let dir = run_dir(req.runs_dir, req.run_id);
    let manifest: Manifest = serde_json::from_str(&fs::read_to_string(dir.join("manifest.json")).map_err(|_| "This run has no saved proposal.")?)
        .map_err(|_| "The saved proposal is damaged.")?;
    if manifest.repo_path != repo.to_string_lossy() || manifest.base_revision != req.expected_base || manifest.tree != expected_tree {
        return Err("The saved proposal is for another repo, revision or change. Nothing was tested.".into());
    }

    let guard = add_worktree(&repo, req.work_root, &format!("nudge-test-{}", req.run_id), req.expected_base)?;
    let head_before = git(&guard.path, &["rev-parse", "HEAD"])?;
    let mut observation = TestObservation {
        repo_path: manifest.repo_path.clone(),
        base_revision: manifest.base_revision.clone(),
        applied_tree: None,
        head_before: head_before.clone(),
        head_after: None,
        tampered: Vec::new(),
        added: Vec::new(),
        not_started: None,
        tester: None,
        report: None,
        worktree_removed: false,
    };

    // Apply the exact proposal and prove it: same tree as the builder's, and not the base.
    let patch = dir.join("proposed.patch");
    if fs::metadata(&patch).map(|m| m.len()).unwrap_or(0) > 0 {
        if let Err(e) = git(&guard.path, &["apply", "--index", "--binary", "--whitespace=nowarn", &patch.to_string_lossy()]) {
            observation.not_started = Some(format!("The proposed patch did not apply: {e}"));
        }
    }
    let _ = git(&guard.path, &["add", "-A"]);
    let applied = git(&guard.path, &["write-tree"]).ok();
    observation.applied_tree = applied.clone();
    if observation.not_started.is_none() && applied.as_deref() != Some(expected_tree) {
        observation.not_started = Some("The tester's checkout does not match the proposed change exactly.".into());
    }
    if observation.not_started.is_none() && head_before != req.expected_base {
        observation.not_started = Some("The tester's checkout is not at the confirmed revision.".into());
    }

    if observation.not_started.is_none() {
        let handoff = guard.path.join(HANDOFF_DIR);
        fs::create_dir_all(&handoff).map_err(|e| e.to_string())?;
        fs::write(handoff.join("ticket.md"), ticket).map_err(|e| e.to_string())?;
        fs::copy(&patch, handoff.join("proposed.patch")).map_err(|e| e.to_string())?;
        let temp = req.work_root.join(format!("nudge-test-{}-tmp", req.run_id));
        let policy = agent_policy(&guard.path, &repo, &temp);
        let tester = launch(&req.launcher, &guard.path, req.prompt, req.timeout, req.sandboxed.then_some(&policy));
        let _ = fs::remove_dir_all(&temp);
        observation.tester = Some(tester?);

        let report = handoff.join("test-report.json");
        if fs::metadata(&report).is_ok_and(|m| m.is_file() && m.len() <= MAX_REPORT_BYTES) {
            observation.report = fs::read_to_string(&report).ok();
        }
        observation.head_after = git(&guard.path, &["rev-parse", "HEAD"]).ok();
        // Everything the tester left, minus Nudge's hand-off folder, against the applied proposal.
        let exclude = format!(":(exclude){HANDOFF_DIR}");
        let _ = git(&guard.path, &["add", "-A", "--", ".", &exclude]);
        if let Some(applied) = &applied {
            let after = git(&guard.path, &["write-tree"]).unwrap_or_default();
            for change in files_changed(&guard.path, &["diff-tree", "-r", "--name-status", applied, &after]) {
                if change.status == "A" {
                    observation.added.push(change);
                } else {
                    observation.tampered.push(change);
                }
            }
        }
    }
    observation.worktree_removed = guard.remove();
    drop(guard);
    Ok(observation)
}

/// Which account and billing route a tool would use, from its own read-only status command.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub tool: String,
    pub found: bool,
    pub path: Option<String>,
    /// The status command's output, shown to the user as written.
    pub output: String,
    pub exit_code: Option<i32>,
}

/// Runs `<program> <args>` (e.g. `claude auth status --json`) with no API keys in the
/// environment, so the answer is about the signed-in account, not a key.
pub fn account_status(tool: &str, program: Option<PathBuf>, args: &[&str]) -> AccountStatus {
    let Some(program) = program else {
        return AccountStatus { tool: tool.into(), found: false, path: None, output: format!("{tool} was not found on this Mac."), exit_code: None };
    };
    let launcher = Launcher { program: program.clone(), args: args.iter().map(|a| a.to_string()).collect() };
    let cwd = std::env::temp_dir();
    match launch(&launcher, &cwd, "", Duration::from_secs(20), None) {
        Ok(summary) => AccountStatus {
            tool: tool.into(),
            found: true,
            path: Some(program.to_string_lossy().into_owned()),
            output: summary.message,
            exit_code: summary.exit_code,
        },
        Err(e) => AccountStatus { tool: tool.into(), found: true, path: Some(program.to_string_lossy().into_owned()), output: e, exit_code: None },
    }
}

/// Codex CLI, once, non-interactive, allowed to write only inside its checkout.
/// Flags were not checked against an installed Codex (none on this Mac): check `codex exec --help`.
pub fn codex_launcher(program: PathBuf) -> Launcher {
    let args = ["exec", "--sandbox", "workspace-write", "--skip-git-repo-check", "-"];
    Launcher { program, args: args.iter().map(|a| a.to_string()).collect() }
}

pub fn find_codex() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let mut candidates: Vec<PathBuf> =
        std::env::var_os("PATH").map(|p| std::env::split_paths(&p).map(|d| d.join("codex")).collect()).unwrap_or_default();
    candidates.extend([
        home.join(".local/bin/codex"),
        home.join(".npm-global/bin/codex"),
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
    ]);
    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

    struct Scene {
        root: PathBuf,
        repo: PathBuf,
        runs: PathBuf,
        work: PathBuf,
        base: String,
    }

    impl Drop for Scene {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn scene(name: &str) -> Scene {
        let root = std::env::temp_dir().join(format!("nudge-build-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let repo = root.join("billing");
        fs::create_dir_all(&repo).unwrap();
        for args in [vec!["init", "-q", "-b", "main"], vec!["config", "user.email", "t@example.com"], vec!["config", "user.name", "T"]] {
            git(&repo, &args).unwrap();
        }
        fs::write(repo.join("calc.sh"), "echo 36\n").unwrap();
        fs::write(repo.join("test.sh"), "test \"$(sh calc.sh)\" = 40\n").unwrap();
        git(&repo, &["add", "-A"]).unwrap();
        git(&repo, &["commit", "-qm", "base"]).unwrap();
        let root = root.canonicalize().unwrap();
        let repo = root.join("billing");
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        Scene { runs: root.join("runs"), work: root.join("work"), root, repo, base }
    }

    fn fake(script: &str) -> Launcher {
        Launcher { program: PathBuf::from("/bin/sh"), args: vec!["-c".into(), script.into()] }
    }

    fn req<'a>(s: &'a Scene, repo: &'a str, launcher: Launcher, sandboxed: bool) -> PhaseRequest<'a> {
        PhaseRequest {
            run_id: RUN,
            selected: repo,
            configured: repo,
            expected_base: &s.base,
            prompt: "prompt",
            timeout: Duration::from_secs(20),
            launcher,
            runs_dir: &s.runs,
            work_root: &s.work,
            sandboxed,
        }
    }

    /// The fake builder fixes calc.sh and adds a brand-new file.
    const BUILDER: &str = "cat >/dev/null; echo 'echo 40' > calc.sh; mkdir -p docs; echo 'new notes' > docs/NEW.md; printf '{\"result\":\"Fixed the total.\"}'";

    /// The fake tester runs the project's test and writes a report naming what it tested.
    fn tester_report(repo: &str, base: &str, tree_source: &str) -> String {
        format!(
            "cat >/dev/null; if sh test.sh; then v=pass; c=0; else v=fail; c=1; fi; cat .nudge/proposed.patch >/dev/null; \
             printf '{{\"verdict\":\"%s\",\"repoPath\":\"{repo}\",\"baseRevision\":\"{base}\",\"snapshotTree\":\"%s\",\
             \"commands\":[{{\"command\":\"sh test.sh\",\"exitCode\":%s,\"output\":\"\"}}]}}' \"$v\" \"{tree_source}\" \"$c\" > .nudge/test-report.json"
        )
    }

    #[test]
    fn the_tester_gets_the_builders_exact_change_including_new_files_not_the_base() {
        let s = scene("handoff");
        let repo = s.repo.to_string_lossy().into_owned();
        let snap = build(req(&s, &repo, fake(BUILDER), false)).unwrap();
        assert!(snap.has_changes);
        assert!(snap.worktree_removed);
        assert_eq!(snap.builder.message, "Fixed the total.");
        let mut files: Vec<_> = snap.files.iter().map(|f| format!("{} {}", f.status, f.path)).collect();
        files.sort();
        assert_eq!(files, ["A docs/NEW.md", "M calc.sh"]);
        assert!(fs::read_to_string(snap.patch_path.clone().unwrap()).unwrap().contains("new notes"));

        // The tester sees the new file and the fix: the base would fail this test.
        let script = format!("{} ; test -f docs/NEW.md || exit 9", tester_report(&repo, &s.base, &snap.tree));
        let seen = test(req(&s, &repo, fake(&script), false), &snap.tree, "Ticket: make the total 40").unwrap();
        assert_eq!(seen.not_started, None);
        assert_eq!(seen.applied_tree.as_deref(), Some(snap.tree.as_str()));
        assert_eq!(seen.head_before, s.base);
        assert_eq!(seen.head_after.as_deref(), Some(s.base.as_str()));
        assert_eq!(seen.tester.as_ref().unwrap().exit_code, Some(0));
        assert!(seen.report.as_ref().unwrap().contains("\"verdict\":\"pass\""));
        assert!(seen.tampered.is_empty());
        assert!(seen.worktree_removed);
        // The main checkout was not touched.
        assert_eq!(git(&s.repo, &["status", "--porcelain"]).unwrap(), "");
        assert_eq!(fs::read_to_string(s.repo.join("calc.sh")).unwrap(), "echo 36\n");
        assert_eq!(git(&s.repo, &["worktree", "list"]).unwrap().lines().count(), 1);
        assert_eq!(git(&s.repo, &["branch", "--list"]).unwrap().trim(), "* main");
    }

    #[test]
    fn a_tester_that_edits_the_proposed_code_or_commits_is_caught() {
        let s = scene("tamper");
        let repo = s.repo.to_string_lossy().into_owned();
        let snap = build(req(&s, &repo, fake(BUILDER), false)).unwrap();
        // "Fixes" the proposal itself, deletes the new file, adds a log.
        let script = format!("{}; echo 'echo 40 # tweaked' > calc.sh; rm docs/NEW.md; echo log > build.log", tester_report(&repo, &s.base, &snap.tree));
        let seen = test(req(&s, &repo, fake(&script), false), &snap.tree, "t").unwrap();
        let mut tampered: Vec<_> = seen.tampered.iter().map(|f| format!("{} {}", f.status, f.path)).collect();
        tampered.sort();
        assert_eq!(tampered, ["D docs/NEW.md", "M calc.sh"]);
        assert_eq!(seen.added.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["build.log"]);

        let commit = format!("{}; git -c user.name=x -c user.email=x@x commit -qam sneaky", tester_report(&repo, &s.base, &snap.tree));
        let seen = test(req(&s, &repo, fake(&commit), false), &snap.tree, "t").unwrap();
        assert_ne!(seen.head_after.as_deref(), Some(s.base.as_str()));
    }

    #[test]
    fn a_proposal_for_another_tree_or_revision_is_never_tested() {
        let s = scene("mismatch");
        let repo = s.repo.to_string_lossy().into_owned();
        let snap = build(req(&s, &repo, fake(BUILDER), false)).unwrap();
        let marker = s.root.join("tester-ran");
        let tester = fake(&format!("touch {}", marker.display()));
        // Wrong tree (e.g. the base's) or a tampered manifest: refused before any checkout.
        let base_tree = git(&s.repo, &["rev-parse", "HEAD^{tree}"]).unwrap();
        assert!(test(req(&s, &repo, tester.clone(), false), &base_tree, "t").unwrap_err().contains("another repo, revision or change"));
        // The repo moved since confirmation.
        fs::write(s.repo.join("other.txt"), "x").unwrap();
        git(&s.repo, &["add", "-A"]).unwrap();
        git(&s.repo, &["commit", "-qm", "moved"]).unwrap();
        assert!(test(req(&s, &repo, tester, false), &snap.tree, "t").unwrap_err().contains("moved"));
        assert!(!marker.exists());
    }

    #[test]
    fn a_builder_that_changes_nothing_has_no_changes() {
        let s = scene("nochange");
        let repo = s.repo.to_string_lossy().into_owned();
        let snap = build(req(&s, &repo, fake("cat >/dev/null; printf '{\"result\":\"BLOCKED: unclear\"}'"), false)).unwrap();
        assert!(!snap.has_changes);
        assert!(snap.patch_path.is_none());
        assert!(snap.builder.message.starts_with("BLOCKED"));
    }

    #[test]
    fn agents_cannot_read_or_write_outside_their_checkout() {
        let s = scene("sandbox");
        let repo = s.repo.to_string_lossy().into_owned();
        let checkout = s.work.join("probe");
        fs::create_dir_all(&checkout).unwrap();
        let secret = s.root.join("secret.txt");
        fs::write(&secret, "private").unwrap();
        // Same rules as the real policy, with this test's folder standing in for the home folder.
        let policy = SandboxPolicy {
            checkout: checkout.clone(),
            protected: vec![s.root.clone()],
            tool_dirs: vec![s.root.join("tool")],
            tool_file_prefixes: vec![s.root.join(".tool.json")],
            read_only: vec![s.repo.join(".git")],
            temp: s.root.join("tmp-probe"),
        };
        fs::create_dir_all(s.root.join("tool")).unwrap();
        let script = format!(
            "cat {secret} > got-secret.txt 2>/dev/null; echo hi > {outside} 2>/dev/null; cat {main} > got-main.txt 2>/dev/null; \
             ls {git} > got-git.txt 2>/dev/null; echo ok > {tool}/x; echo ok > {toolfile}; echo mine > mine.txt",
            secret = secret.display(),
            outside = s.root.join("outside.txt").display(),
            main = s.repo.join("calc.sh").display(),
            git = s.repo.join(".git").display(),
            tool = s.root.join("tool").display(),
            toolfile = s.root.join(".tool.json").display(),
        );
        let out = launch(&fake(&script), &checkout, "", Duration::from_secs(10), Some(&policy)).unwrap();
        assert_eq!(out.exit_code, Some(0));
        let read = |f: &str| fs::read_to_string(checkout.join(f)).unwrap_or_default();
        assert_eq!(read("got-secret.txt"), "", "read a protected file");
        assert_eq!(read("got-main.txt"), "", "read the main checkout");
        assert!(!s.root.join("outside.txt").exists(), "wrote outside the checkout");
        assert!(read("got-git.txt").contains("HEAD"), "the repo's .git stays readable");
        assert_eq!(read("mine.txt"), "mine\n");
        assert!(s.root.join("tool/x").exists() && s.root.join(".tool.json").exists());
        let _ = repo;
    }

    #[test]
    fn the_real_policy_covers_home_volumes_and_the_main_checkout() {
        let p = agent_policy(Path::new("/tmp/w/c"), Path::new("/Users/me/billing"), Path::new("/tmp/w/t"));
        let profile = p.profile();
        assert!(profile.contains("(deny file-read* file-write*"));
        assert!(profile.contains("(subpath \"/Volumes\")"));
        assert!(profile.contains("(subpath \"/Users/me/billing\")"));
        assert!(profile.contains("(allow file-read* (subpath \"/Users/me/billing/.git\"))"));
        assert!(profile.trim_end().ends_with("(allow file-read* file-write* (subpath \"/tmp/w/c\"))"));
    }

    #[test]
    fn api_keys_never_reach_an_agent() {
        let s = scene("env");
        std::env::set_var("ANTHROPIC_API_KEY", "sk-should-not-pass");
        std::env::set_var("OPENAI_API_KEY", "sk-should-not-pass");
        let out = launch(&fake("cat >/dev/null; env"), &s.root, "", Duration::from_secs(5), None).unwrap();
        std::env::remove_var("ANTHROPIC_API_KEY");
        std::env::remove_var("OPENAI_API_KEY");
        assert!(!out.message.contains("API_KEY"), "{}", out.message);
    }

    #[test]
    fn the_codex_launcher_is_non_interactive_and_workspace_only() {
        let args = codex_launcher(PathBuf::from("codex")).args.join(" ");
        assert_eq!(args, "exec --sandbox workspace-write --skip-git-repo-check -");
        assert!(!args.contains("danger"));
    }
}
