//! Shows notifications and reports clicks on them.
//!
//! macOS: the notification plugin sends through the old NSUserNotification API, which
//! current macOS accepts without error and then drops, so the bundled app uses
//! UNUserNotificationCenter directly. Elsewhere, and in `tauri dev` (no app bundle,
//! where UNUserNotificationCenter cannot be used), the plugin is used.

use tauri::{AppHandle, Runtime};
use tauri_plugin_notification::NotificationExt;

/// Called with the notification id when the user clicks a notification.
pub type OnClick = Box<dyn Fn(Option<i32>) + Send + Sync + 'static>;

/// Sets up click handling and asks for permission. Call once at startup.
pub fn init<R: Runtime>(app: &AppHandle<R>, on_click: OnClick) -> Result<(), String> {
    if is_test_build(app) {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    if macos::available() {
        macos::init(on_click);
        return Ok(());
    }
    app.notification()
        .on_action(move |action| {
            if action.action_id() == "tap" {
                on_click(action.notification().map(|n| n.id()));
            }
        })
        .map_err(|e| e.to_string())
}

/// The isolated build of scripts/cloud-test/native.mjs. It prints notifications instead of showing
/// them, so testing neither asks for permission nor interrupts the user.
pub fn is_test_build<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config().identifier.ends_with(".cloudtest")
}

/// Takes everything Nudge has shown out of Notification Center.
pub fn remove_all<R: Runtime>(app: &AppHandle<R>) {
    if is_test_build(app) {
        println!("notifications removed");
        return;
    }
    #[cfg(target_os = "macos")]
    if macos::available() {
        macos::remove_all();
    }
}

/// Shows a notification now.
pub fn show<R: Runtime>(app: &AppHandle<R>, id: i32, title: &str, body: &str) -> Result<(), String> {
    if is_test_build(app) {
        println!("notification: {title} | {body}");
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    if macos::available() {
        return macos::show(id, title, body);
    }
    app.notification()
        .builder()
        .id(id)
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
mod macos {
    use std::sync::mpsc;
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AllocAnyThread, DefinedClass};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationDefaultActionIdentifier,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSound,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };

    use super::OnClick;

    /// UNUserNotificationCenter needs a real app bundle; `tauri dev` runs a bare binary.
    pub fn available() -> bool {
        let bundle = NSBundle::mainBundle();
        bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
    }

    pub struct Ivars {
        on_click: OnClick,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "DaybookNotificationDelegate"]
        #[ivars = Ivars]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// Show banners even while Nudge is the frontmost app.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let action = response.actionIdentifier();
                if &*action == unsafe { UNNotificationDefaultActionIdentifier } {
                    let id = response.notification().request().identifier().to_string().parse::<i32>().ok();
                    (self.ivars().on_click)(id);
                }
                handler.call(());
            }
        }
    );

    impl Delegate {
        fn new(on_click: OnClick) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Ivars { on_click });
            unsafe { msg_send![super(this), init] }
        }
    }

    pub fn init(on_click: OnClick) {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let delegate = Delegate::new(on_click);
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center keeps a weak reference; the delegate lives as long as the app.
        std::mem::forget(delegate);

        let done = RcBlock::new(|granted: Bool, error: *mut NSError| {
            if !granted.as_bool() {
                let reason = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
                eprintln!("Nudge: notifications not allowed ({})", reason.unwrap_or_else(|| "denied".into()));
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge,
            &done,
        );
    }

    pub fn remove_all() {
        UNUserNotificationCenter::currentNotificationCenter().removeAllDeliveredNotifications();
    }

    pub fn show(id: i32, title: &str, body: &str) -> Result<(), String> {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&id.to_string()),
            &content,
            None,
        );

        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let done = RcBlock::new(move |error: *mut NSError| {
            let result = match unsafe { error.as_ref() } {
                Some(e) => Err(e.localizedDescription().to_string()),
                None => Ok(()),
            };
            let _ = tx.send(result);
        });
        UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, Some(&done));
        // The answer comes back on a system queue; don't hang if it never does.
        rx.recv_timeout(Duration::from_secs(5)).unwrap_or(Ok(()))
    }
}
