//! Notifications scheduled from the Rust side, so they fire while the window is
//! hidden: the daily planning reminder (Phase 3) and reminder due alerts (Phase 4).
//!
//! Times are wall-clock times in the Mac's local time zone (chrono::Local), checked
//! every 20 seconds. The schedule, the reminder alerts and what has already fired are
//! kept in `<app config>/scheduler.json`, so a restart neither loses them nor fires twice.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use chrono::{Datelike, Duration as ChronoDuration, Local, NaiveDate, NaiveDateTime, NaiveTime};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Notification id of the planning reminder.
pub const PLANNING_NOTIFICATION_ID: i32 = 1;
const TEST_NOTIFICATION_ID: i32 = 2;
/// Reminder alerts get ids from here up (one per alert while the app runs).
const FIRST_REMINDER_NOTIFICATION_ID: i32 = 1000;
/// More reminders than this due at once are announced in one notification.
const MAX_SEPARATE_ALERTS: usize = 3;

/// If the Mac was asleep or the app started late, the planning reminder still fires
/// up to this long after its time, once.
const CATCH_UP_HOURS: i64 = 3;
/// Same for reminder alerts; a missed follow-up is still worth hearing about.
const REMINDER_CATCH_UP_HOURS: i64 = 12;
const TICK: Duration = Duration::from_secs(20);
/// Cloud mode: asks the frontend to check its access and look for changes, once a minute.
const CLOUD_CHECK_EVENT: &str = "cloud-check";
const CLOUD_CHECK_TICKS: u64 = 3;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanningConfig {
    pub enabled: bool,
    /// `HH:mm`, local time.
    pub time: String,
    /// Reminder due alerts on or off.
    #[serde(default = "yes")]
    pub reminders_enabled: bool,
    /// `HH:mm` for reminders that have no time of their own; None = the planning time.
    #[serde(default)]
    pub reminder_time: Option<String>,
}

fn yes() -> bool {
    true
}

impl Default for PlanningConfig {
    fn default() -> Self {
        Self { enabled: true, time: "08:30".into(), reminders_enabled: true, reminder_time: None }
    }
}

impl PlanningConfig {
    /// The time used for reminders without a time.
    fn default_reminder_time(&self) -> &str {
        self.reminder_time.as_deref().unwrap_or(&self.time)
    }
}

/// One reminder alert, computed by the frontend (`reminderAlerts` in src/domain/reminders.ts).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReminderAlert {
    /// Changes whenever the alert moment changes; each key fires once.
    pub key: String,
    pub reminder_id: String,
    pub title: String,
    pub body: String,
    /// `YYYY-MM-DD`, local.
    pub date: String,
    /// `HH:mm`, local; None = the planning reminder time.
    pub time: Option<String>,
    /// From a workspace with its own working days: skip the day-off check below.
    #[serde(default)]
    pub any_day: bool,
}

/// One leave: an inclusive range of local dates, `YYYY-MM-DD`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LeaveRange {
    pub start_date: String,
    pub end_date: String,
}

/// Working days and leave. On a day off, nothing is notified.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkCalendar {
    /// When false, notifications also arrive on days off.
    pub quiet_on_days_off: bool,
    /// ISO weekdays, 1 = Monday ... 7 = Sunday.
    pub working_days: Vec<u32>,
    pub leaves: Vec<LeaveRange>,
}

impl Default for WorkCalendar {
    fn default() -> Self {
        Self { quiet_on_days_off: true, working_days: vec![1, 2, 3, 4, 5], leaves: Vec::new() }
    }
}

impl WorkCalendar {
    /// True on weekends (non-working days) and leave, when quiet days are on.
    fn is_quiet(&self, date: NaiveDate) -> bool {
        if !self.quiet_on_days_off {
            return false;
        }
        let key = date.format("%Y-%m-%d").to_string();
        !self.working_days.contains(&date.weekday().number_from_monday())
            || self.leaves.iter().any(|l| l.start_date.as_str() <= key.as_str() && key.as_str() <= l.end_date.as_str())
    }
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Persisted {
    work_calendar: WorkCalendar,
    planning: PlanningConfig,
    /// Local date (YYYY-MM-DD) the planning reminder last fired.
    last_planning_date: Option<String>,
    alerts: Vec<ReminderAlert>,
    /// Keys of alerts that already fired.
    fired: Vec<String>,
}

/// Today's numbers, pushed by the frontend whenever tasks change, so the
/// notification can say what is planned.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    pub date: String,
    pub pending: u32,
    pub overdue: u32,
}

/// Where a clicked notification should take the user.
pub enum ClickTarget {
    Daily,
    Reminders(Option<String>),
}

pub struct Scheduler {
    path: PathBuf,
    state: Mutex<Persisted>,
    summary: Mutex<Option<DaySummary>>,
    /// Cloud mode: reminder texts stay in memory only, and nothing fires before a signed-in app
    /// has said what to announce in this run.
    cloud: bool,
    armed: AtomicBool,
    /// Notification id -> reminder id, for notifications shown while the app runs.
    shown: Mutex<HashMap<i32, String>>,
    next_id: Mutex<i32>,
}

fn parse_time(value: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(value, "%H:%M").ok()
}

fn plural(n: u32, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// The planning notification text for `today`.
fn planning_body(summary: Option<&DaySummary>, today: &str) -> String {
    match summary.filter(|s| s.date == today) {
        Some(s) if s.pending == 0 && s.overdue == 0 => {
            "Nothing planned yet. Take a minute to plan your day.".into()
        }
        Some(s) if s.overdue == 0 => format!(
            "{} for today. Take a minute to plan your day.",
            plural(s.pending, "task", "tasks")
        ),
        Some(s) => format!(
            "{} for today and {} overdue. Take a minute to plan your day.",
            plural(s.pending, "task", "tasks"),
            s.overdue
        ),
        None => "Take a minute to plan your day.".into(),
    }
}

/// Whether the planning reminder is due at `now` (local), given when it last fired.
fn planning_due(config: &PlanningConfig, calendar: &WorkCalendar, last: Option<&str>, now: NaiveDateTime) -> bool {
    if !config.enabled || calendar.is_quiet(now.date()) {
        return false;
    }
    let Some(time) = parse_time(&config.time) else { return false };
    let today = now.date();
    if last == Some(today.format("%Y-%m-%d").to_string().as_str()) {
        return false;
    }
    let at = today.and_time(time);
    now >= at && now < at + ChronoDuration::hours(CATCH_UP_HOURS)
}

/// The moment an alert should fire, or None if its date or time is not valid.
fn alert_moment(alert: &ReminderAlert, default_time: &str) -> Option<NaiveDateTime> {
    let date = NaiveDate::parse_from_str(&alert.date, "%Y-%m-%d").ok()?;
    let time = parse_time(alert.time.as_deref().unwrap_or(default_time))
        .or_else(|| parse_time("09:00"))?;
    Some(date.and_time(time))
}

/// Alerts that should fire at `now` and have not fired yet.
fn due_alerts<'a>(state: &'a Persisted, now: NaiveDateTime) -> Vec<&'a ReminderAlert> {
    if !state.planning.reminders_enabled {
        return Vec::new();
    }
    state
        .alerts
        .iter()
        .filter(|a| !state.fired.contains(&a.key))
        // Normally the frontend already moved these to a working day; this is the safety net.
        .filter(|a| {
            a.any_day
                || NaiveDate::parse_from_str(&a.date, "%Y-%m-%d").is_ok_and(|d| !state.work_calendar.is_quiet(d))
        })
        .filter(|a| {
            alert_moment(a, state.planning.default_reminder_time()).is_some_and(|at| {
                now >= at && now < at + ChronoDuration::hours(REMINDER_CATCH_UP_HOURS)
            })
        })
        .collect()
}

fn read_state(path: &Path) -> Option<Persisted> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

impl Scheduler {
    pub fn load(path: PathBuf) -> Self {
        let state = read_state(&path).unwrap_or_default();
        Self::new(path, state, false)
    }

    /// Cloud mode keeps its own file, so neither mode's reminders reach the other. The first time,
    /// it takes over the notification times chosen for local mode, and nothing else.
    pub fn load_cloud(path: PathBuf, local: &Path) -> Self {
        let mut state = read_state(&path).unwrap_or_else(|| Persisted {
            planning: read_state(local).unwrap_or_default().planning,
            ..Default::default()
        });
        state.alerts.clear();
        Self::new(path, state, true)
    }

    fn new(path: PathBuf, state: Persisted, cloud: bool) -> Self {
        Self {
            path,
            cloud,
            armed: AtomicBool::new(!cloud),
            state: Mutex::new(state),
            summary: Mutex::new(None),
            shown: Mutex::new(HashMap::new()),
            next_id: Mutex::new(FIRST_REMINDER_NOTIFICATION_ID),
        }
    }

    fn save(&self, state: &Persisted) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let mut value = serde_json::json!(state);
        if self.cloud {
            value["alerts"] = serde_json::json!([]);
            value["workCalendar"] = serde_json::json!(WorkCalendar::default());
        }
        if let Ok(text) = serde_json::to_string_pretty(&value) {
            if let Err(error) = fs::write(&self.path, text) {
                eprintln!("Nudge: could not save the notification schedule: {error}");
            }
        }
    }

    pub fn planning(&self) -> PlanningConfig {
        self.state.lock().unwrap().planning.clone()
    }

    pub fn set_planning(&self, config: PlanningConfig) -> Result<(), String> {
        if parse_time(&config.time).is_none() {
            return Err("The reminder time is not valid.".into());
        }
        if config.reminder_time.as_deref().is_some_and(|t| parse_time(t).is_none()) {
            return Err("The default reminder time is not valid.".into());
        }
        let mut state = self.state.lock().unwrap();
        if state.planning.time != config.time {
            // A new time today should still fire today if it is still ahead.
            state.last_planning_date = None;
        }
        state.planning = config;
        self.save(&state);
        Ok(())
    }

    pub fn set_work_calendar(&self, calendar: WorkCalendar) {
        let mut state = self.state.lock().unwrap();
        if state.work_calendar != calendar {
            state.work_calendar = calendar;
            self.save(&state);
        }
    }

    pub fn set_summary(&self, summary: DaySummary) {
        *self.summary.lock().unwrap() = Some(summary);
    }

    /// Replaces the reminder alerts. Fired keys are kept only for alerts still present,
    /// so an unchanged alert does not fire again and the list does not grow forever.
    pub fn set_alerts(&self, alerts: Vec<ReminderAlert>) {
        let mut state = self.state.lock().unwrap();
        state.fired.retain(|key| alerts.iter().any(|a| &a.key == key));
        if state.alerts != alerts {
            state.alerts = alerts;
        }
        self.save(&state);
        self.armed.store(true, Ordering::SeqCst);
    }

    /// Cloud mode, on sign-out or lost access: forgets every reminder, the day's numbers and the
    /// leave dates, and stays silent until a signed-in app sends new ones. What already fired is
    /// remembered, so getting access back does not announce it twice.
    pub fn clear(&self) {
        self.armed.store(false, Ordering::SeqCst);
        let mut state = self.state.lock().unwrap();
        state.alerts.clear();
        state.work_calendar = WorkCalendar::default();
        self.save(&state);
        *self.summary.lock().unwrap() = None;
        self.shown.lock().unwrap().clear();
    }

    /// How many reminder alerts are waiting or already announced.
    pub fn alert_count(&self) -> usize {
        self.state.lock().unwrap().alerts.len()
    }

    pub fn click_target(&self, notification_id: Option<i32>) -> ClickTarget {
        match notification_id {
            Some(id) if id >= FIRST_REMINDER_NOTIFICATION_ID => {
                ClickTarget::Reminders(self.shown.lock().unwrap().get(&id).cloned())
            }
            _ => ClickTarget::Daily,
        }
    }

    fn take_id(&self) -> i32 {
        let mut next = self.next_id.lock().unwrap();
        let id = *next;
        *next += 1;
        id
    }

    fn tick<R: Runtime>(&self, app: &AppHandle<R>) {
        let now = Local::now().naive_local();
        let today = now.date().format("%Y-%m-%d").to_string();
        let mut state = self.state.lock().unwrap();
        // Checked under the lock, so nothing is announced once `clear` has returned.
        if !self.armed.load(Ordering::SeqCst) {
            return;
        }
        let mut changed = false;

        if planning_due(&state.planning, &state.work_calendar, state.last_planning_date.as_deref(), now) {
            let body = planning_body(self.summary.lock().unwrap().as_ref(), &today);
            let shown = crate::notify::show(app, PLANNING_NOTIFICATION_ID, "Plan your day", &body);
            if let Err(error) = shown {
                eprintln!("Nudge: could not show the planning reminder: {error}");
            }
            // Record it either way so a failing notification does not retry every 20 seconds.
            state.last_planning_date = Some(today);
            changed = true;
        }

        let due: Vec<ReminderAlert> = due_alerts(&state, now).into_iter().cloned().collect();
        if !due.is_empty() {
            if due.len() > MAX_SEPARATE_ALERTS {
                let id = self.take_id();
                let titles: Vec<&str> = due.iter().take(3).map(|a| a.title.as_str()).collect();
                let body = format!("{}, and {} more", titles.join(", "), due.len() - titles.len());
                self.show(app, id, &format!("{} reminders due", due.len()), &body, None);
            } else {
                for alert in &due {
                    let id = self.take_id();
                    self.show(app, id, &alert.title, &alert.body, Some(alert.reminder_id.clone()));
                }
            }
            state.fired.extend(due.into_iter().map(|a| a.key));
            changed = true;
        }

        if changed {
            self.save(&state);
        }
    }

    fn show<R: Runtime>(&self, app: &AppHandle<R>, id: i32, title: &str, body: &str, reminder: Option<String>) {
        if let Some(reminder_id) = reminder {
            self.shown.lock().unwrap().insert(id, reminder_id);
        }
        if let Err(error) = crate::notify::show(app, id, title, body) {
            eprintln!("Nudge: could not show a reminder: {error}");
        }
    }
}

/// Starts the background loop. It lives as long as the app.
pub fn start<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        for tick in 0u64.. {
            app.state::<Scheduler>().tick(&app);
            thread::sleep(TICK);
            // A hidden window's own timers may sleep; this reaches it, so lost access is noticed.
            if tick % CLOUD_CHECK_TICKS == 0 && crate::mode::is_cloud(&app) {
                let _ = app.emit(CLOUD_CHECK_EVENT, ());
            }
        }
    });
}

pub fn send_test<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    crate::notify::show(
        app,
        TEST_NOTIFICATION_ID,
        "Nudge notifications work",
        "You will get the planning reminder like this. Click it to open Daily Tasks.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(h: u32, m: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 11, 11).unwrap().and_hms_opt(h, m, 0).unwrap()
    }

    fn alert(key: &str, date: &str, time: Option<&str>) -> ReminderAlert {
        ReminderAlert {
            key: key.into(),
            reminder_id: "r".into(),
            title: "Design review".into(),
            body: "Email reminder".into(),
            date: date.into(),
            time: time.map(Into::into),
            any_day: false,
        }
    }

    #[test]
    fn fires_once_at_or_after_the_time() {
        let config = PlanningConfig::default();
        assert!(!planning_due(&config, &WorkCalendar::default(), None, at(8, 29)));
        assert!(planning_due(&config, &WorkCalendar::default(), None, at(8, 30)));
        assert!(planning_due(&config, &WorkCalendar::default(), None, at(11, 0)));
        assert!(!planning_due(&config, &WorkCalendar::default(), None, at(11, 31)));
        assert!(!planning_due(&config, &WorkCalendar::default(), Some("2026-11-11"), at(8, 31)));
        assert!(planning_due(&config, &WorkCalendar::default(), Some("2026-11-10"), at(8, 31)));
    }

    #[test]
    fn respects_disabled_and_bad_times() {
        assert!(!planning_due(&PlanningConfig { enabled: false, ..Default::default() }, &WorkCalendar::default(), None, at(9, 0)));
        assert!(!planning_due(&PlanningConfig { time: "8.30".into(), ..Default::default() }, &WorkCalendar::default(), None, at(9, 0)));
    }

    #[test]
    fn describes_the_day() {
        let s = |pending, overdue| DaySummary { date: "2026-11-11".into(), pending, overdue };
        assert_eq!(planning_body(Some(&s(3, 0)), "2026-11-11"), "3 tasks for today. Take a minute to plan your day.");
        assert_eq!(
            planning_body(Some(&s(1, 2)), "2026-11-11"),
            "1 task for today and 2 overdue. Take a minute to plan your day."
        );
        assert_eq!(planning_body(Some(&s(0, 0)), "2026-11-11"), "Nothing planned yet. Take a minute to plan your day.");
        // A summary from yesterday is not used.
        assert_eq!(planning_body(Some(&s(3, 0)), "2026-11-12"), "Take a minute to plan your day.");
    }

    #[test]
    fn reminder_alerts_fire_at_their_time_or_the_default() {
        let state = Persisted {
            alerts: vec![
                alert("timed", "2026-11-11", Some("14:00")),
                alert("untimed", "2026-11-11", None),
                alert("tomorrow", "2026-11-12", None),
                alert("stale", "2026-11-10", Some("08:00")),
            ],
            ..Default::default()
        };
        let keys = |now| due_alerts(&state, now).iter().map(|a| a.key.clone()).collect::<Vec<_>>();
        assert_eq!(keys(at(8, 0)), Vec::<String>::new());
        assert_eq!(keys(at(8, 30)), vec!["untimed"]);
        assert_eq!(keys(at(14, 0)), vec!["timed", "untimed"]);
        // More than 12 hours late is dropped.
        assert!(!keys(at(23, 0)).contains(&"stale".to_string()));
    }

    #[test]
    fn reminder_preferences_apply() {
        let mut state = Persisted { alerts: vec![alert("untimed", "2026-11-11", None)], ..Default::default() };
        state.planning.reminder_time = Some("10:00".into());
        assert!(due_alerts(&state, at(9, 0)).is_empty());
        assert_eq!(due_alerts(&state, at(10, 0)).len(), 1);
        state.planning.reminders_enabled = false;
        assert!(due_alerts(&state, at(10, 0)).is_empty());
    }

    #[test]
    fn quiet_on_weekends_and_leave() {
        let mut calendar = WorkCalendar::default();
        let saturday = NaiveDate::from_ymd_opt(2026, 11, 14).unwrap().and_hms_opt(9, 0, 0).unwrap();
        // 2026-11-11 (at()) is a Wednesday.
        assert!(planning_due(&PlanningConfig::default(), &calendar, None, at(9, 0)));
        assert!(!planning_due(&PlanningConfig::default(), &calendar, None, saturday));
        calendar.leaves.push(LeaveRange { start_date: "2026-11-10".into(), end_date: "2026-11-12".into() });
        assert!(!planning_due(&PlanningConfig::default(), &calendar, None, at(9, 0)));
        let state = Persisted { alerts: vec![alert("a", "2026-11-11", Some("09:00"))], work_calendar: calendar.clone(), ..Default::default() };
        assert!(due_alerts(&state, at(9, 30)).is_empty());
        // An alert from another workspace (its own working days) still fires.
        let other = ReminderAlert { any_day: true, ..alert("b", "2026-11-11", Some("09:00")) };
        let state = Persisted { alerts: vec![other], work_calendar: calendar.clone(), ..Default::default() };
        assert_eq!(due_alerts(&state, at(9, 30)).len(), 1);
        // Switched off: notifications on days off too.
        calendar.quiet_on_days_off = false;
        assert!(planning_due(&PlanningConfig::default(), &calendar, None, saturday));
    }

    #[test]
    fn cloud_reminders_stay_off_the_disk_and_are_forgotten_on_sign_out() {
        let dir = std::env::temp_dir().join(format!("nudge-scheduler-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let (local, cloud) = (dir.join("scheduler.json"), dir.join("cloud-scheduler.json"));
        let mine = Scheduler::load(local.clone());
        mine.set_planning(PlanningConfig { time: "07:15".into(), ..Default::default() }).unwrap();
        mine.set_alerts(vec![alert("local", "2026-11-11", None)]);
        let local_before = fs::read_to_string(&local).unwrap();

        let scheduler = Scheduler::load_cloud(cloud.clone(), &local);
        assert_eq!(scheduler.planning().time, "07:15");
        assert_eq!(scheduler.alert_count(), 0);
        assert!(!scheduler.armed.load(Ordering::SeqCst), "silent until signed in");

        scheduler.set_alerts(vec![alert("a", "2026-11-11", None)]);
        scheduler.state.lock().unwrap().fired.push("a".into());
        scheduler.set_summary(DaySummary { date: "2026-11-11".into(), pending: 3, overdue: 1 });
        scheduler.set_work_calendar(WorkCalendar {
            leaves: vec![LeaveRange { start_date: "2026-11-20".into(), end_date: "2026-11-21".into() }],
            ..Default::default()
        });
        assert!(scheduler.armed.load(Ordering::SeqCst));
        let saved = fs::read_to_string(&cloud).unwrap();
        assert!(!saved.contains("Design review") && !saved.contains("2026-11-20"), "{saved}");

        scheduler.clear();
        assert_eq!(scheduler.alert_count(), 0);
        assert!(scheduler.summary.lock().unwrap().is_none());
        assert!(scheduler.state.lock().unwrap().work_calendar.leaves.is_empty());
        assert!(!scheduler.armed.load(Ordering::SeqCst));
        // Access is back: the alert announced before is not announced again.
        scheduler.set_alerts(vec![alert("a", "2026-11-11", None)]);
        assert!(due_alerts(&scheduler.state.lock().unwrap(), at(9, 30)).is_empty());

        // A restart starts silent, and local mode's file was never touched.
        assert_eq!(Scheduler::load_cloud(cloud, &local).alert_count(), 0);
        assert_eq!(fs::read_to_string(&local).unwrap(), local_before);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn fired_alerts_do_not_fire_again() {
        let state = Persisted {
            alerts: vec![alert("a", "2026-11-11", Some("09:00"))],
            fired: vec!["a".into()],
            ..Default::default()
        };
        assert!(due_alerts(&state, at(9, 30)).is_empty());
    }
}
