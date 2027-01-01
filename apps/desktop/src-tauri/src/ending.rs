//! Before a window closes, the app ends or the local server stops for another folder, open editors
//! save what was typed last. No runtime asks the page then (beforeunload), so the app does: every
//! page whether its window may close (apps/web use-save-before-close.ts). The server alone could not
//! tell: text the engine has not sent yet and text files never reach its sessions.
//!
//! All of it waits on threads of its own, the windows stay usable, and a page or a server that
//! hangs holds nothing up for longer than local::STOP_TIMEOUT.

use std::collections::HashSet;
use std::sync::{mpsc, Mutex, OnceLock, TryLockError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, CloseRequestApi, Manager, WebviewWindow};

use crate::{local, LocalState};

/// How long the pages have for it, as the server's SAVE_GRACE_MS (apps/server/src/shutdown.ts);
/// the rest of local::STOP_TIMEOUT is the server's.
const SAVE_TIMEOUT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(20);

/// Any page but one with an open file leaves the question unanswered: it may close. A word and not
/// a boolean, which a webview may hand over as 0.
const ASK: &str = "window.schreibzeugMayClose?.() === false ? 'saving' : 'free'";

/// Set once the app is ending: when it stops waiting for the local server.
#[derive(Default)]
pub struct Ending(OnceLock<Instant>);

impl Ending {
    pub fn has_begun(&self) -> bool {
        self.0.get().is_some()
    }

    /// False when it had begun before; the first deadline counts.
    fn begin(&self) -> bool {
        self.0.set(Instant::now() + local::STOP_TIMEOUT).is_ok()
    }

    fn deadline(&self) -> Instant {
        *self.0.get_or_init(|| Instant::now() + local::STOP_TIMEOUT)
    }
}

/// Asks with `ask`, which passes the answer on, until it is no longer "saving" or `deadline` is over.
fn wait_until_free(ask: impl Fn(mpsc::Sender<String>), deadline: Instant) {
    let is_saving = || {
        let (answer, answered) = mpsc::channel();
        ask(answer);
        let left = deadline.saturating_duration_since(Instant::now());
        matches!(answered.recv_timeout(left), Ok(answer) if answer.contains("saving"))
    };
    while is_saving() && Instant::now() < deadline {
        std::thread::sleep(POLL);
    }
}

fn save_page(window: &WebviewWindow, deadline: Instant) {
    let ask = |answer: mpsc::Sender<String>| {
        let _ = window.eval_with_callback(ASK, move |text| {
            let _ = answer.send(text);
        });
    };
    wait_until_free(ask, deadline);
}

/// Lets the editors in all windows save, at the same time.
pub fn save_pages(app: &AppHandle) {
    let deadline = Instant::now() + SAVE_TIMEOUT;
    std::thread::scope(|scope| {
        for window in app.webview_windows().into_values() {
            scope.spawn(move || save_page(&window, deadline));
        }
    });
}

/// Stops the server by `deadline`. Another thread may hold it, starting or stopping it for a new
/// folder (ensure_local); one it does not hand over in time ends by itself, its input closes with
/// the app.
fn stop_server(running: &Mutex<Option<local::Running>>, deadline: Instant) {
    loop {
        match running.try_lock() {
            Ok(mut running) => {
                if let Some(running) = running.take() {
                    running.stop(deadline);
                }
                return;
            }
            Err(TryLockError::WouldBlock) if Instant::now() < deadline => std::thread::sleep(POLL),
            Err(_) => return,
        }
    }
}

/// Stops the local server if it still runs. At the exit itself this waits on the main thread, where
/// no page can be asked: only the system ends the app without asking first (macOS from the Dock or
/// at logout, Windows at shutdown). The server then asks the editors it knows of.
pub fn stop_local(app: &AppHandle) {
    stop_server(
        &app.state::<LocalState>().running,
        app.state::<Ending>().deadline(),
    );
}

/// Ends the app once the editors have saved and the local server has ended.
pub fn quit(app: &AppHandle) {
    if !app.state::<Ending>().begin() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        save_pages(&app);
        stop_local(&app);
        app.exit(0);
    });
}

/// Ob mit den Fenstern in `closing` die App endet: Von den offenen (`open`) bleibt keines.
fn ends_app<'a>(open: impl Iterator<Item = &'a str>, _closing: &HashSet<String>) -> bool {
    open.count() == 1
}

/// Closes a window once its editor has saved; the last one ends the app.
pub fn on_close_requested(app: &AppHandle, label: &str, api: &CloseRequestApi) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    api.prevent_close();
    let windows = app.webview_windows();
    if ends_app(windows.keys().map(String::as_str), &HashSet::new()) {
        return quit(app);
    }
    std::thread::spawn(move || {
        save_page(&window, Instant::now() + SAVE_TIMEOUT);
        let _ = window.destroy();
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    const SOON: Duration = Duration::from_millis(300);
    /// Far more than SOON and far less than waiting without a deadline.
    const LATE: Duration = Duration::from_secs(5);

    #[test]
    fn ends_the_app_with_the_last_window_that_is_not_closing_yet() {
        let closing = |labels: &[&str]| labels.iter().map(|label| label.to_string()).collect();
        let open = || ["main", "window-0"].into_iter();
        assert!(!ends_app(open(), &closing(&["window-0"])));
        // „Alle Fenster schließen“: Das erste speichert noch, da schließt schon das zweite.
        assert!(ends_app(open(), &closing(&["window-0", "main"])));
        assert!(ends_app(
            ["main"].into_iter(),
            &closing(&["window-0", "main"])
        ));
    }

    #[test]
    fn asks_until_the_page_has_saved() {
        let asked = Cell::new(0);
        let ask = |answer: mpsc::Sender<String>| {
            asked.set(asked.get() + 1);
            let text = if asked.get() < 3 { "saving" } else { "free" };
            answer.send(format!("\"{text}\"")).unwrap();
        };
        wait_until_free(ask, Instant::now() + LATE);
        assert_eq!(asked.get(), 3);
    }

    #[test]
    fn does_not_wait_for_a_page_that_never_saves_or_never_answers() {
        let start = Instant::now();
        let saving = |answer: mpsc::Sender<String>| answer.send("\"saving\"".to_owned()).unwrap();
        wait_until_free(saving, start + SOON);
        assert!(start.elapsed() >= SOON);
        let kept = Cell::new(None);
        wait_until_free(|answer| kept.set(Some(answer)), Instant::now() + SOON);
        assert!(start.elapsed() < LATE);
    }

    #[test]
    fn does_not_wait_for_a_start_that_takes_longer() {
        let running = Mutex::new(None);
        let _starting = running.lock().unwrap();
        let start = Instant::now();
        stop_server(&running, start + SOON);
        assert!(start.elapsed() < LATE);
    }

    #[cfg(unix)]
    #[test]
    fn kills_a_server_that_hangs_at_the_deadline() {
        let server = local::tests::start_test_server("hangs.sh");
        let root = server.root.clone();
        let running = Mutex::new(Some(server));
        let start = Instant::now();
        stop_server(&running, start + SOON);
        let took = start.elapsed();
        std::fs::remove_dir_all(&root).unwrap();
        assert!(running.lock().unwrap().is_none());
        assert!(took >= SOON && took < LATE, "took {took:?}");
    }
}
