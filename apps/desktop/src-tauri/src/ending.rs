//! Bevor ein Fenster schließt, die App endet, das Hauptfenster weitergeht oder der lokale Server für
//! einen anderen Ordner endet, speichern die offenen Editoren, was zuletzt getippt wurde. Beim
//! Schließen fragt keine Laufzeit nach `beforeunload`, deshalb fragt die App selbst jede Seite, ob ihr
//! Fenster zugehen darf (apps/web use-save-before-close.ts). Der Server allein könnte es nicht sagen:
//! Text, den die Engine noch nicht gesendet hat, und Textdateien kennen seine Sitzungen nicht.
//!
//! Gewartet wird in eigenen Threads, die Fenster bleiben bedienbar. Eine Seite oder ein Server, der
//! hängt, hält das Ende der App höchstens local::STOP_TIMEOUT und EXIT_TIMEOUT auf.

use std::collections::HashSet;
use std::sync::{mpsc, Mutex, OnceLock, TryLockError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, CloseRequestApi, Manager, WebviewWindow};

use crate::{local, LocalState};

/// So lange haben die Seiten, wie SAVE_GRACE_MS des Servers (apps/server/src/shutdown.ts); der Rest
/// von local::STOP_TIMEOUT gehört dem Server.
const SAVE_TIMEOUT: Duration = Duration::from_secs(5);

/// So lange hat ein Fenster, mit dem die App nicht endet: Hier drängt nichts, und die Engine ist in
/// einem großen Dokument so lange beschäftigt (docs/internals/collaboration-protocol.md, JOIN_WAIT_MS).
const WINDOW_TIMEOUT: Duration = Duration::from_secs(20);
const POLL: Duration = Duration::from_millis(20);

/// So lange nach der Frist hat die Laufzeit noch, um ihre Fenster abzubauen; meist braucht sie 0,2 Sekunden.
const EXIT_TIMEOUT: Duration = Duration::from_secs(1);

/// Jede Seite ohne offene Datei lässt die Frage unbeantwortet: Sie darf zugehen. Ein Wort statt eines
/// Wahrheitswerts, den ein Webview auch als 0 übergeben könnte.
const ASK: &str = "window.schreibzeugMayClose?.() === false ? 'saving' : 'free'";

#[derive(Default)]
pub struct Ending {
    /// Gesetzt, sobald die App endet: bis wann sie auf den lokalen Server wartet.
    deadline: OnceLock<Instant>,
    /// Die Fenster, die zugehen, sobald ihr Editor gespeichert hat.
    closing: Mutex<HashSet<String>>,
}

impl Ending {
    pub fn has_begun(&self) -> bool {
        self.deadline.get().is_some()
    }

    /// Falsch, wenn es schon begonnen hatte; es gilt die erste Frist.
    fn begin(&self) -> bool {
        self.deadline
            .set(Instant::now() + local::STOP_TIMEOUT)
            .is_ok()
    }

    fn deadline(&self) -> Instant {
        *self
            .deadline
            .get_or_init(|| Instant::now() + local::STOP_TIMEOUT)
    }
}

/// Fragt mit `ask`, das die Antwort weitergibt, bis sie nicht mehr „saving“ ist oder `deadline` vorbei.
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

fn save_page_by(window: &WebviewWindow, deadline: Instant) {
    let ask = |answer: mpsc::Sender<String>| {
        let _ = window.eval_with_callback(ASK, move |text| {
            let _ = answer.send(text);
        });
    };
    wait_until_free(ask, deadline);
}

/// Lässt den Editor in diesem Fenster speichern. Nie auf dem Hauptthread: Dort käme keine Antwort an.
pub fn save_page(window: &WebviewWindow) {
    save_page_by(window, Instant::now() + SAVE_TIMEOUT);
}

/// Lässt die Editoren in allen Fenstern speichern, gleichzeitig.
pub fn save_pages(app: &AppHandle) {
    std::thread::scope(|scope| {
        for window in app.webview_windows().into_values() {
            scope.spawn(move || save_page(&window));
        }
    });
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
        app.state::<Ending>().deadline(),
    );
}

/// Beendet die App, sobald die Editoren gespeichert haben und der lokale Server zu Ende ist.
pub fn quit(app: &AppHandle) {
    if !app.state::<Ending>().begin() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        save_pages(&app);
        stop_local(&app);
        exit_by(|| app.exit(0), app.state::<Ending>().deadline());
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

/// Schließt ein Fenster, sobald sein Editor gespeichert hat; bleibt kein anderes, endet die App.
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
        quit(app);
    } else if is_first {
        std::thread::spawn(move || {
            save_page_by(&window, Instant::now() + WINDOW_TIMEOUT);
            let _ = window.destroy();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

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
        assert!(!ending.has_begun());
        assert!(ending.begin());
        let first = ending.deadline();
        // Cmd+Q und gleich darauf das letzte Fenster: Das zweite Ende verlängert nichts.
        std::thread::sleep(POLL);
        assert!(!ending.begin());
        assert_eq!(ending.deadline(), first);
        assert!(ending.has_begun());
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
    fn waits_for_the_person_as_long_as_the_page_asks() {
        let start = Instant::now();
        let ask = |answer: mpsc::Sender<String>| {
            let is_asking = start.elapsed() < SOON * 2;
            let text = if is_asking { "asking" } else { "free" };
            answer.send(format!("\"{text}\"")).unwrap();
        };
        wait_until_free(ask, start + SOON);
        assert!(start.elapsed() >= SOON * 2, "went on while the page asked");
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
