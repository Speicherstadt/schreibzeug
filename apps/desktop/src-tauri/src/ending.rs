//! Das Ende: ein Fenster schließt, die App endet, der lokale Server endet. Vorher speichern die offenen
//! Editoren, was zuletzt getippt wurde (asking.rs); bleibt die Person in einem, endet nichts davon.
//!
//! Gewartet wird in eigenen Threads, die Fenster bleiben bedienbar. Eine Seite oder ein Server, der
//! hängt, hält das Ende der App höchstens local::STOP_TIMEOUT und EXIT_TIMEOUT auf.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock, TryLockError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, CloseRequestApi, Manager, WebviewWindow};

use crate::asking::{save_all, save_page, Haste};
use crate::{local, LocalState};

const POLL: Duration = Duration::from_millis(20);

/// So lange nach der Frist hat die Laufzeit noch, um ihre Fenster abzubauen; meist braucht sie 0,2 Sekunden.
const EXIT_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Default)]
pub struct Ending {
    /// Ob ein Versuch läuft, die App zu beenden; die Person kann ihn noch abbrechen.
    quitting: AtomicBool,
    /// Gesetzt, sobald die App endet: bis wann sie auf den lokalen Server wartet.
    deadline: OnceLock<Instant>,
    /// Die Fenster, die zugehen, sobald ihr Editor gespeichert hat.
    closing: Mutex<HashSet<String>>,
}

impl Ending {
    /// Falsch, wenn schon ein Versuch läuft.
    fn try_quit(&self) -> bool {
        !self.quitting.swap(true, Ordering::SeqCst)
    }

    fn give_up(&self) {
        self.quitting.store(false, Ordering::SeqCst);
    }

    pub fn has_begun(&self) -> bool {
        self.deadline.get().is_some()
    }

    fn deadline_or(&self, deadline: Instant) -> Instant {
        *self.deadline.get_or_init(|| deadline)
    }

    fn stays_open(&self, label: &str) {
        if let Ok(mut closing) = self.closing.lock() {
            closing.remove(label);
        }
    }
}

/// Beendet den Server bis `deadline`. Ein anderer Thread kann ihn halten, der ihn für einen neuen
/// Ordner startet oder beendet (ensure_local); gibt er ihn nicht rechtzeitig her, endet der Server von
/// selbst, denn mit der App schließt seine Eingabe.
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

/// Beendet den lokalen Server, falls er noch läuft. Beim Ende selbst wartet das auf dem Hauptthread, wo
/// sich keine Seite fragen lässt: Nur das System beendet die App, ohne vorher zu fragen (macOS über das
/// Dock oder beim Abmelden, Windows beim Herunterfahren). Dann bittet der Server die Editoren, die er kennt.
pub fn stop_local(app: &AppHandle) {
    stop_server(
        &app.state::<LocalState>().running,
        app.state::<Ending>()
            .deadline_or(Instant::now() + local::STOP_TIMEOUT),
    );
}

/// Beendet die App, sobald die Editoren gespeichert haben und der lokale Server zu Ende ist. Bleibt die
/// Person in einem Fenster, endet sie nicht; `last`, mit dem sie geendet hätte, schließt dann für sich.
pub fn quit(app: &AppHandle, last: Option<WebviewWindow>) {
    if !app.state::<Ending>().try_quit() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let ending = app.state::<Ending>();
        let Some(start) = save_all(&app, Haste::Ends) else {
            ending.give_up();
            if let Some(window) = last {
                close(&app, &window);
            }
            return;
        };
        let deadline = ending.deadline_or(start + local::STOP_TIMEOUT);
        stop_local(&app);
        exit_by(|| app.exit(0), deadline);
    });
}

/// Beendet den Prozess über `exit` und, hat das EXIT_TIMEOUT nach `deadline` nicht gewirkt, hart: CEF wartet
/// beim Ende ohne Grenze auf jede Seite (tauri-runtime-cef, exit_if_done), auch auf eine, deren Skript hängt.
fn exit_by(exit: impl FnOnce(), deadline: Instant) {
    exit();
    std::thread::sleep((deadline + EXIT_TIMEOUT).saturating_duration_since(Instant::now()));
    std::process::exit(0);
}

/// Ob mit den Fenstern in `closing` die App endet: Von den offenen (`open`) bleibt keines.
fn ends_app<'a>(mut open: impl Iterator<Item = &'a str>, closing: &HashSet<String>) -> bool {
    open.all(|label| closing.contains(label))
}

/// Schließt das Fenster, sobald sein Editor gespeichert hat, oder lässt es offen, wenn die Person bleibt.
fn close(app: &AppHandle, window: &WebviewWindow) {
    if save_page(window) {
        let _ = window.destroy();
    } else {
        app.state::<Ending>().stays_open(window.label());
    }
}

/// Ein Fenster soll zugehen; bleibt kein anderes, endet die App.
pub fn on_close_requested(app: &AppHandle, label: &str, api: &CloseRequestApi) {
    let windows = app.webview_windows();
    let Some(window) = windows.get(label).cloned() else {
        return;
    };
    let ending = app.state::<Ending>();
    let Ok(mut closing) = ending.closing.lock() else {
        return;
    };
    api.prevent_close();
    let is_first = closing.insert(label.to_owned());
    if ends_app(windows.keys().map(String::as_str), &closing) {
        quit(app, Some(window));
    } else if is_first {
        let app = app.clone();
        std::thread::spawn(move || close(&app, &window));
    }
}

/// Ein Fenster ist zu. Das Hauptfenster kann unter demselben Namen wiederkommen (windows.rs).
pub fn on_destroyed(app: &AppHandle, label: &str) {
    app.state::<Ending>().stays_open(label);
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOON: Duration = Duration::from_millis(300);
    /// Viel mehr als SOON und viel weniger als ein Warten ohne Frist.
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
    fn begins_to_end_once_and_keeps_the_first_deadline() {
        let ending = Ending::default();
        assert!(ending.try_quit());
        assert!(!ending.has_begun());
        let first = Instant::now();
        assert_eq!(ending.deadline_or(first), first);
        // Cmd+Q und gleich darauf das letzte Fenster: Das zweite Ende verlängert nichts.
        assert!(!ending.try_quit());
        assert_eq!(ending.deadline_or(first + LATE), first);
        assert!(ending.has_begun());
    }

    #[test]
    fn can_end_later_after_the_person_stayed() {
        let ending = Ending::default();
        assert!(ending.try_quit());
        ending.give_up();
        assert!(!ending.has_begun());
        assert!(ending.try_quit());
    }

    /// Läuft in einem eigenen Prozess, den es beendet: diesem Testprogramm mit nur diesem Test.
    #[test]
    fn ends_even_if_the_webviews_never_do() {
        const ENDS: &str = "SCHREIBZEUG_TEST_ENDS";
        if std::env::var_os(ENDS).is_some() {
            exit_by(|| {}, Instant::now());
            panic!("the process went on");
        }
        let name = "ending::tests::ends_even_if_the_webviews_never_do";
        let ended = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", name])
            .env(ENDS, "1")
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&ended.stdout);
        assert!(ended.status.success(), "{said}");
    }

    /// Läuft in einem eigenen Prozess wie der Test darüber.
    #[test]
    fn lets_the_runtime_end_the_app_before_it_does_so_itself() {
        const ASKED: &str = "SCHREIBZEUG_TEST_ASKED";
        if let Some(asked) = std::env::var_os(ASKED) {
            exit_by(|| std::fs::write(asked, "").unwrap(), Instant::now());
        }
        let asked =
            std::env::temp_dir().join(format!("schreibzeug-{}", local::new_token().unwrap()));
        let name = "ending::tests::lets_the_runtime_end_the_app_before_it_does_so_itself";
        let start = Instant::now();
        std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", name])
            .env(ASKED, &asked)
            .output()
            .unwrap();
        let took = start.elapsed();
        assert!(
            std::fs::remove_file(&asked).is_ok(),
            "the runtime was not asked to end"
        );
        assert!(took >= EXIT_TIMEOUT, "ended hard after {took:?}");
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
