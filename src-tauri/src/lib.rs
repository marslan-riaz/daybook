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

/// Must match DB_URL in src/data/repositories/sqlite.ts.
const DB_URL: &str = "sqlite:daybook.db";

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
    let open = MenuItem::with_id(app, "open", "Open Daybook", true, None::<&str>)?;
    let today = MenuItem::with_id(app, "today", "Today's tasks", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Daybook", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &today, &separator, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Daybook")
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
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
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

            // The window starts hidden (tauri.conf.json); show it unless started at login.
            if !std::env::args().any(|arg| arg == HIDDEN_ARG) {
                show_main(&handle, None);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Daybook running in the menu bar so notifications still fire.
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
            files::write_safety_backup
        ])
        .build(tauri::generate_context!())
        .expect("error while building Daybook");

    #[allow(unused_variables)]
    app.run(|app, event| match event {
        // macOS: clicking the Dock icon while the window is hidden brings it back.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => show_main(app, None),
        _ => {}
    });
}
