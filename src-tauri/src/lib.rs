mod agent_run;
mod bridge;
mod build_test;
mod files;
mod notify;
mod scheduler;

use std::fs;
use std::path::{Path, PathBuf};

use scheduler::{ClickTarget, DaySummary, PlanningConfig, ReminderAlert, Scheduler, WorkCalendar};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_sql::{Migration, MigrationKind};

/// Passed by the login item so a launch at startup stays in the menu bar.
const HIDDEN_ARG: &str = "--hidden";
/// Event the frontend listens to; the payload is a route such as "daily".
const NAVIGATE_EVENT: &str = "navigate";
/// Event asking the Reminders screen to highlight one reminder; the payload is its id.
const FOCUS_REMINDER_EVENT: &str = "focus-reminder";

/// One database per workspace (Office, Personal, Agents). Must match DB_URLS in src/data/index.ts.
const DB_URLS: [&str; 3] = ["sqlite:daybook.db", "sqlite:personal.db", "sqlite:agents.db"];

const IMAGE_EXTENSIONS: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "heic", "bmp"];

/// Add new migrations to the end of this list. Never edit one that has shipped.
fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "create tasks, attachments, daily notes and settings",
            sql: include_str!("../migrations/0001_init.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "weekly planning and reminders",
            sql: include_str!("../migrations/0002_weekly_and_reminders.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "recurring tasks",
            sql: include_str!("../migrations/0003_recurring_tasks.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "reminder snooze",
            sql: include_str!("../migrations/0004_reminder_snooze.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "custom reminder types",
            sql: include_str!("../migrations/0005_reminder_types.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "leaves",
            sql: include_str!("../migrations/0006_leaves.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "task bridge request ledger",
            sql: include_str!("../migrations/0007_bridge_requests.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "task source (manual or agent)",
            sql: include_str!("../migrations/0008_task_source.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "task comments",
            sql: include_str!("../migrations/0009_task_comments.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "agent runs (simulated dry runs)",
            sql: include_str!("../migrations/0010_agent_runs.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

fn is_safe_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn attachments_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("attachments"))
}

/// Copies an image the user picked into `<app data>/attachments/<task_id>/<file_id>.<ext>`
/// and returns the path relative to the app data folder. Only that relative path is
/// stored in the database.
#[tauri::command]
fn save_attachment(
    app: tauri::AppHandle,
    task_id: String,
    file_id: String,
    source_path: String,
) -> Result<String, String> {
    if !is_safe_id(&task_id) || !is_safe_id(&file_id) {
        return Err("Invalid attachment id".into());
    }
    let source = Path::new(&source_path);
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .ok_or("The file has no extension")?;
    if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Unsupported image type: .{ext}"));
    }
    let dir = attachments_root(&app)?.join(&task_id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file_name = format!("{file_id}.{ext}");
    fs::copy(source, dir.join(&file_name)).map_err(|e| e.to_string())?;
    Ok(format!("attachments/{task_id}/{file_name}"))
}

/// Deletes a stored attachment. Accepts only paths this app created.
#[tauri::command]
fn delete_attachment(app: tauri::AppHandle, stored_path: String) -> Result<(), String> {
    let parts: Vec<&str> = stored_path.split('/').collect();
    let valid = parts.len() == 3
        && parts[0] == "attachments"
        && is_safe_id(parts[1])
        && !parts[2].contains("..")
        && !parts[2].contains('\\');
    if !valid {
        return Err("Invalid attachment path".into());
    }
    let file = attachments_root(&app)?.join(parts[1]).join(parts[2]);
    if file.exists() {
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---- Notifications, launch at login ------------------------------------------------

#[tauri::command]
fn get_planning_reminder(scheduler: tauri::State<'_, Scheduler>) -> PlanningConfig {
    scheduler.planning()
}

#[tauri::command]
fn set_planning_reminder(scheduler: tauri::State<'_, Scheduler>, config: PlanningConfig) -> Result<(), String> {
    scheduler.set_planning(config)
}

/// The frontend pushes today's numbers whenever tasks change.
#[tauri::command]
fn update_day_summary(scheduler: tauri::State<'_, Scheduler>, summary: DaySummary) {
    scheduler.set_summary(summary);
}

/// The frontend pushes working days and leaves whenever they change.
#[tauri::command]
fn set_work_calendar(scheduler: tauri::State<'_, Scheduler>, calendar: WorkCalendar) {
    scheduler.set_work_calendar(calendar);
}

/// The frontend pushes the reminder alerts whenever reminders change.
#[tauri::command]
fn set_reminder_alerts(scheduler: tauri::State<'_, Scheduler>, alerts: Vec<ReminderAlert>) {
    scheduler.set_alerts(alerts);
}

#[tauri::command]
async fn send_test_notification(app: AppHandle) -> Result<(), String> {
    scheduler::send_test(&app)
}

#[tauri::command]
fn get_launch_at_login(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    let result = if enabled { manager.enable() } else { manager.disable() };
    result.map_err(|e| e.to_string())
}

// ---- Local task bridge (see bridge.rs) ---------------------------------------------

#[tauri::command]
fn bridge_listening(bridge: tauri::State<'_, bridge::Bridge>) {
    bridge.listening();
}

#[tauri::command]
fn bridge_respond(
    bridge: tauri::State<'_, bridge::Bridge>,
    request_id: String,
    body: String,
    response: String,
) -> Result<(), String> {
    bridge.respond(&request_id, &body, &response)
}

// ---- Run Claude once (see agent_run.rs) ---------------------------------------------

/// Checks the selected folder against the configured billing repo and reads its base revision.
#[tauri::command]
async fn agent_run_preflight(selected: String, configured: String) -> Result<agent_run::Preflight, String> {
    tauri::async_runtime::spawn_blocking(move || agent_run::preflight(&selected, &configured))
        .await
        .map_err(|e| e.to_string())?
}

/// Where the Claude executable is, if it can be found (shown before launch).
#[tauri::command]
fn agent_run_claude_path() -> Option<String> {
    agent_run::find_claude().map(|p| p.to_string_lossy().into_owned())
}

/// Shows a folder picker for the billing repo.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app.dialog().file().blocking_pick_folder();
    let Some(picked) = picked else { return Ok(None) };
    Ok(Some(picked.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned()))
}

/// Runs Claude once, after the user confirmed the ticket, folder and base revision.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn agent_run_claude_once(
    app: AppHandle,
    run_id: String,
    selected: String,
    configured: String,
    expected_base: String,
    prompt: String,
    timeout_secs: u64,
) -> Result<agent_run::RunOutcome, String> {
    let program = agent_run::find_claude().ok_or("Claude Code (the claude command) was not found on this Mac.")?;
    let diffs_dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("agent-runs");
    let work_root = std::env::temp_dir().join("nudge-runs");
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(30, agent_run::MAX_TIMEOUT_SECS));
    tauri::async_runtime::spawn_blocking(move || {
        agent_run::run_once(agent_run::RunRequest {
            run_id: &run_id,
            selected: &selected,
            configured: &configured,
            expected_base: &expected_base,
            prompt: &prompt,
            timeout,
            launcher: agent_run::claude_launcher(program),
            diffs_dir: &diffs_dir,
            work_root: &work_root,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- Build and test: Claude builds, Codex tests (see build_test.rs) -------------------

fn agent_dirs(app: &AppHandle) -> Result<(std::path::PathBuf, std::path::PathBuf), String> {
    let runs = app.path().app_data_dir().map_err(|e| e.to_string())?.join("agent-runs");
    Ok((runs, std::env::temp_dir().join("nudge-runs")))
}

/// Read-only account checks: which account and billing route each tool would use.
#[tauri::command]
async fn agent_account_status() -> Vec<build_test::AccountStatus> {
    tauri::async_runtime::spawn_blocking(|| {
        vec![
            build_test::account_status("claude", agent_run::find_claude(), &["auth", "status", "--json"]),
            build_test::account_status("codex", build_test::find_codex(), &["login", "status"]),
        ]
    })
    .await
    .unwrap_or_default()
}

/// Phase 1: Claude builds in a disposable, sandboxed checkout; its exact changes are saved.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn agent_build(
    app: AppHandle,
    run_id: String,
    selected: String,
    configured: String,
    expected_base: String,
    prompt: String,
    timeout_secs: u64,
) -> Result<build_test::BuildSnapshot, String> {
    let program = agent_run::find_claude().ok_or("Claude Code (the claude command) was not found on this Mac.")?;
    let (runs_dir, work_root) = agent_dirs(&app)?;
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(30, agent_run::MAX_TIMEOUT_SECS));
    tauri::async_runtime::spawn_blocking(move || {
        build_test::build(build_test::PhaseRequest {
            run_id: &run_id,
            selected: &selected,
            configured: &configured,
            expected_base: &expected_base,
            prompt: &prompt,
            timeout,
            launcher: agent_run::claude_launcher(program),
            runs_dir: &runs_dir,
            work_root: &work_root,
            sandboxed: true,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Phase 2: Codex builds and tests exactly that change in a fresh, sandboxed checkout.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn agent_test(
    app: AppHandle,
    run_id: String,
    selected: String,
    configured: String,
    expected_base: String,
    expected_tree: String,
    prompt: String,
    ticket: String,
    timeout_secs: u64,
) -> Result<build_test::TestObservation, String> {
    let program = build_test::find_codex().ok_or("Codex (the codex command) was not found on this Mac.")?;
    let (runs_dir, work_root) = agent_dirs(&app)?;
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(30, agent_run::MAX_TIMEOUT_SECS));
    tauri::async_runtime::spawn_blocking(move || {
        build_test::test(
            build_test::PhaseRequest {
                run_id: &run_id,
                selected: &selected,
                configured: &configured,
                expected_base: &expected_base,
                prompt: &prompt,
                timeout,
                launcher: build_test::codex_launcher(program),
                runs_dir: &runs_dir,
                work_root: &work_root,
                sandboxed: true,
            },
            &expected_tree,
            &ticket,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- Window and menu bar -------------------------------------------------------------

/// Brings the main window back (it is hidden, not closed, when the user closes it)
/// and optionally switches the screen.
fn show_main<R: Runtime>(app: &AppHandle<R>, route: Option<&str>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    if let Some(route) = route {
        let _ = app.emit(NAVIGATE_EVENT, route);
    }
}

fn build_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Nudge", true, None::<&str>)?;
    let today = MenuItem::with_id(app, "today", "Today's tasks", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Nudge", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &today, &separator, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Nudge")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app, None),
            "today" => show_main(app, Some("daily")),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(
            DB_URLS
                .iter()
                .fold(tauri_plugin_sql::Builder::default(), |builder, url| builder.add_migrations(url, migrations()))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG])))
        .setup(|app| {
            let handle = app.handle().clone();
            let config_dir = handle.path().app_config_dir()?;
            app.manage(Scheduler::load(config_dir.join("scheduler.json")));

            // Clicking the planning notification opens Daily Tasks; a reminder opens Reminders on it.
            let on_click = handle.clone();
            notify::init(
                &handle,
                Box::new(move |id| match on_click.state::<Scheduler>().click_target(id) {
                    ClickTarget::Daily => show_main(&on_click, Some("daily")),
                    ClickTarget::Reminders(reminder) => {
                        show_main(&on_click, Some("reminders"));
                        if let Some(reminder_id) = reminder {
                            let _ = on_click.emit(FOCUS_REMINDER_EVENT, reminder_id);
                        }
                    }
                }),
            )?;

            build_tray(&handle)?;
            scheduler::start(handle.clone());

            app.manage(bridge::Bridge::new(&bridge::root(&handle)?));
            bridge::start(handle.clone());

            // The window starts hidden (tauri.conf.json); show it unless started at login.
            if !std::env::args().any(|arg| arg == HIDDEN_ARG) {
                show_main(&handle, None);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Nudge running in the menu bar so notifications still fire.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            save_attachment,
            delete_attachment,
            get_planning_reminder,
            set_planning_reminder,
            update_day_summary,
            set_reminder_alerts,
            set_work_calendar,
            send_test_notification,
            get_launch_at_login,
            set_launch_at_login,
            files::save_file,
            files::open_text_file,
            files::write_safety_backup,
            bridge_listening,
            bridge_respond,
            agent_run_preflight,
            agent_run_claude_path,
            agent_run_claude_once,
            pick_folder,
            agent_account_status,
            agent_build,
            agent_test
        ])
        .build(tauri::generate_context!())
        .expect("error while building Nudge");

    #[allow(unused_variables)]
    app.run(|app, event| match event {
        // macOS: clicking the Dock icon while the window is hidden brings it back.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => show_main(app, None),
        _ => {}
    });
}
