//! Fragt die Seiten, bevor ihr Fenster zugeht oder woandershin geht (apps/web use-save-before-close.ts):
//! Auf die Frage speichern die offenen Editoren, was zuletzt getippt wurde. Beim Schließen fragt keine
//! Laufzeit nach `beforeunload`, deshalb tut es die App. Der Server allein könnte es nicht sagen: Text, den
//! die Engine noch nicht gesendet hat, und Textdateien kennen seine Sitzungen nicht.
//!
//! Scheitert das Speichern, fragt die Seite die Person, ob sie bleibt oder ohne Speichern geht, und darauf
//! wartet die App ohne Frist; auf alles andere mit. Nie auf dem Hauptthread: Dort käme keine Antwort an.

use std::collections::HashSet;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::WebviewWindow;

/// So lange haben die Seiten, wenn die App endet, wie SAVE_GRACE_MS des Servers
/// (apps/server/src/shutdown.ts); der Rest von local::STOP_TIMEOUT gehört dem Server.
pub const SAVE_TIMEOUT: Duration = Duration::from_secs(5);

/// So lange haben sie sonst: Nichts drängt, und die Engine ist in einem großen Dokument so lange
/// beschäftigt (docs/internals/collaboration-protocol.md, JOIN_WAIT_MS). Nach der Hälfte fragt die Seite
/// die Person (apps/web use-leave-after-save.ts LEAVE_TIMEOUT_MS).
const CALM_TIMEOUT: Duration = Duration::from_secs(20);
const POLL: Duration = Duration::from_millis(20);
/// Mehr Verspätung hat kein Warten, nur ein Rechner, der geschlafen hat.
const LAG: Duration = Duration::from_secs(1);
/// Dauert eine Runde länger, folgt noch eine.
const BRIEF: Duration = Duration::from_secs(1);

/// Ein Wort statt eines Wahrheitswerts, den ein Webview auch als 0 übergeben könnte.
const ASK: &str = "String(window.schreibzeugMayClose?.())";

/// Was eine Seite antwortet (apps/web desktop.ts MayClose).
enum Answer {
    Free,
    Saving,
    /// Das Speichern dauert, und die Seite fragt die Person, ob sie darauf wartet.
    Slow,
    /// Das Speichern ist gescheitert, und die Seite fragt die Person.
    Asking,
    Stays,
}

/// Jede Seite ohne offene Datei lässt die Frage unbeantwortet: Sie darf zugehen.
fn answer_of(text: &str) -> Answer {
    match text.trim_matches('"') {
        "false" => Answer::Saving,
        "slow" => Answer::Slow,
        "asking" => Answer::Asking,
        "stays" => Answer::Stays,
        _ => Answer::Free,
    }
}

/// Worauf es bei einer Seite hinausläuft.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Free,
    /// Ihre Frist ist vorbei, und die App macht ohne sie weiter.
    GaveUp,
    /// Frei, nachdem sie die Person gefragt hat: Das kann Minuten gedauert haben.
    FreeAfterQuestion,
    Stays,
}

/// Ob die App auf die Seite wartet, um zu enden.
#[derive(Clone, Copy, PartialEq)]
pub enum Haste {
    Ends,
    Calm,
}

impl Haste {
    fn patience(self) -> Duration {
        match self {
            Haste::Ends => SAVE_TIMEOUT,
            Haste::Calm => CALM_TIMEOUT,
        }
    }

    /// Für jede weitere Runde ohne Rückfrage. Endet die App, ist ihre Frist da schon zum Teil vorbei.
    fn patience_again(self) -> Duration {
        match self {
            Haste::Ends => BRIEF,
            Haste::Calm => CALM_TIMEOUT,
        }
    }
}

/// Fragt mit `ask` alle Seiten zugleich, so lange geduldig und ohne die genannten. Scheitert mit den Namen der
/// Fenster, in denen die Person bleibt. Hat eine Seite gefragt oder lange gespeichert, folgt noch eine Runde:
/// In den anderen Fenstern kann inzwischen jemand weitergetippt haben.
pub fn in_rounds(
    haste: Haste,
    ask: impl Fn(Duration, &HashSet<String>) -> Vec<(String, Outcome)>,
) -> Result<(), Vec<String>> {
    let mut patience = haste.patience();
    let mut gave_up = HashSet::new();
    loop {
        let start = Instant::now();
        let outcomes = ask(patience, &gave_up);
        let labels_of = |wanted: Outcome| -> Vec<String> {
            let with = outcomes.iter().filter(|(_, outcome)| *outcome == wanted);
            with.map(|(label, _)| label.clone()).collect()
        };
        let staying = labels_of(Outcome::Stays);
        if !staying.is_empty() {
            return Err(staying);
        }
        if !labels_of(Outcome::FreeAfterQuestion).is_empty() {
            patience = haste.patience();
            gave_up.clear();
        } else if start.elapsed() < BRIEF {
            return Ok(());
        } else {
            patience = haste.patience_again();
            gave_up.extend(labels_of(Outcome::GaveUp));
        }
    }
}

/// Ob der Rechner geschlafen hat, seit `since`, obwohl nur `planned` vergehen sollte: Auf manchen Systemen
/// läuft die Uhr dabei weiter (Windows, QueryPerformanceCounter), und jede Frist wäre vorbei.
fn has_slept(since: Instant, planned: Duration) -> bool {
    since.elapsed() > planned + LAG
}

/// Fragt mit `ask`, das die Antwort weitergibt, bis die Seite frei ist, die Person bleibt oder die Seite
/// `patience` lang nur speichert oder schweigt. Steht dort ein Dialog, ruft es einmal `alert` und wartet
/// ohne Frist; auf ein langsames Speichern nicht, wenn die App endet.
fn wait_for_page(
    ask: impl Fn(mpsc::Sender<String>),
    alert: impl Fn(),
    patience: Duration,
    haste: Haste,
) -> Outcome {
    let mut deadline = Instant::now() + patience;
    let mut has_asked = false;
    loop {
        let start = Instant::now();
        let planned = deadline.saturating_duration_since(start);
        let (answer, answered) = mpsc::channel();
        ask(answer);
        let left = deadline.saturating_duration_since(Instant::now());
        let is_question = match answered.recv_timeout(left).as_deref().map(answer_of) {
            Ok(Answer::Stays) => {
                if !has_asked {
                    alert();
                }
                return Outcome::Stays;
            }
            Ok(Answer::Asking) => true,
            Ok(Answer::Slow) => haste == Haste::Calm,
            Ok(Answer::Saving) => false,
            Err(mpsc::RecvTimeoutError::Timeout) if !has_slept(start, planned) => {
                return Outcome::GaveUp;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => false,
            // Ohne offene Datei, oder das Fenster ist zu und verwirft die Frage.
            Ok(Answer::Free) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        if is_question && !has_asked {
            alert();
            has_asked = true;
        }
        if is_question || has_slept(start, planned) {
            deadline = Instant::now() + patience;
        } else if Instant::now() >= deadline {
            return Outcome::GaveUp;
        }
        let pause = Instant::now();
        std::thread::sleep(POLL);
        if has_slept(pause, POLL) {
            deadline = Instant::now() + patience;
        }
    }
    if has_asked {
        Outcome::FreeAfterQuestion
    } else {
        Outcome::Free
    }
}

/// Lässt den Editor in diesem Fenster speichern, `patience` lang.
pub fn save_in(window: &WebviewWindow, haste: Haste, patience: Duration) -> Outcome {
    let ask = |answer: mpsc::Sender<String>| {
        let _ = window.eval_with_callback(ASK, move |text| {
            let _ = answer.send(text);
        });
    };
    // Sonst stünde die Frage hinter einem anderen Fenster oder in der Taskleiste.
    let alert = || {
        let _ = window.unminimize();
        let _ = window.set_focus();
    };
    wait_for_page(ask, alert, patience, haste)
}

/// Lässt den Editor in diesem Fenster speichern; falsch, wenn die Person bleibt.
pub fn save_page(window: &WebviewWindow) -> bool {
    save_in(window, Haste::Calm, CALM_TIMEOUT) != Outcome::Stays
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    const SOON: Duration = Duration::from_millis(300);
    /// Viel mehr als SOON und viel weniger als ein Warten ohne Frist.
    const LATE: Duration = Duration::from_secs(5);

    fn say(answer: &mpsc::Sender<String>, text: &str) {
        answer.send(format!("\"{text}\"")).unwrap();
    }

    /// Eine Seite, die der Reihe nach antwortet und bei der letzten Antwort bleibt; ergibt auch, wie oft sie
    /// gefragt wurde und wie oft das Fenster nach vorn kam.
    fn outcome_of(answers: &[&str], haste: Haste) -> (Outcome, usize, usize) {
        let (asked, alerted) = (Cell::new(0), Cell::new(0));
        let ask = |answer: mpsc::Sender<String>| {
            say(&answer, answers[asked.get().min(answers.len() - 1)]);
            asked.set(asked.get() + 1);
        };
        let outcome = wait_for_page(ask, || alerted.set(alerted.get() + 1), SOON, haste);
        (outcome, asked.get(), alerted.get())
    }

    #[test]
    fn asks_until_the_page_has_saved() {
        let (outcome, asked, alerted) = outcome_of(&["false", "false", "true"], Haste::Ends);
        assert_eq!((outcome, asked, alerted), (Outcome::Free, 3, 0));
    }

    #[test]
    fn a_page_without_an_open_file_is_free_at_once() {
        assert_eq!(
            outcome_of(&["undefined"], Haste::Ends),
            (Outcome::Free, 1, 0)
        );
    }

    #[test]
    fn shows_a_window_that_asks_once_and_takes_its_answer() {
        let asking = ["false", "asking", "asking", "undefined"];
        let left = (Outcome::FreeAfterQuestion, 4, 1);
        assert_eq!(outcome_of(&asking, Haste::Ends), left);
        let stays = ["false", "asking", "stays"];
        assert_eq!(outcome_of(&stays, Haste::Ends), (Outcome::Stays, 3, 1));
    }

    /// Laptop zugeklappt, während der Dialog offen ist: Auf manchen Systemen läuft die Uhr im Schlaf weiter.
    /// Wie in der App kommt jede Antwort erst kurz nach der Frage.
    #[test]
    fn still_waits_for_the_person_after_the_computer_slept() {
        let asked = Cell::new(0);
        let ask = |answer: mpsc::Sender<String>| {
            asked.set(asked.get() + 1);
            if asked.get() == 2 {
                std::thread::sleep(SOON * 5);
            }
            let text = if asked.get() < 4 { "asking" } else { "stays" };
            std::thread::spawn(move || {
                std::thread::sleep(POLL);
                let _ = answer.send(text.to_owned());
            });
        };
        let outcome = wait_for_page(ask, || {}, SOON, Haste::Ends);
        assert_eq!(outcome, Outcome::Stays);
    }

    #[test]
    fn lets_a_save_go_on_after_the_computer_slept() {
        let asked = Cell::new(0);
        let ask = |answer: mpsc::Sender<String>| {
            asked.set(asked.get() + 1);
            if asked.get() == 2 {
                std::thread::sleep(SOON * 5);
            }
            say(&answer, if asked.get() < 4 { "false" } else { "true" });
        };
        wait_for_page(ask, || {}, SOON, Haste::Ends);
        assert_eq!(asked.get(), 4);
    }

    /// Eine anderswo geänderte Textdatei: Der Konfliktdialog ist offen, ohne dass die Seite „asking“ sagt.
    #[test]
    fn shows_a_window_that_stays_without_having_asked() {
        let answers = ["false", "stays"];
        assert_eq!(outcome_of(&answers, Haste::Ends), (Outcome::Stays, 2, 1));
    }

    #[test]
    fn waits_for_the_person_as_long_as_the_page_asks() {
        let start = Instant::now();
        let ask = |answer: mpsc::Sender<String>| {
            let is_asking = start.elapsed() < SOON * 2;
            say(&answer, if is_asking { "asking" } else { "undefined" });
        };
        wait_for_page(ask, || {}, SOON, Haste::Ends);
        assert!(start.elapsed() >= SOON * 2, "went on while the page asked");
    }

    #[test]
    fn waits_for_a_slow_save_only_if_the_app_does_not_end() {
        let slow = |haste| {
            let start = Instant::now();
            let ask = |answer: mpsc::Sender<String>| {
                let is_slow = start.elapsed() < SOON * 2;
                say(&answer, if is_slow { "slow" } else { "true" });
            };
            wait_for_page(ask, || {}, SOON, haste);
            start.elapsed()
        };
        assert!(slow(Haste::Calm) >= SOON * 2);
        assert!(slow(Haste::Ends) < SOON * 2);
    }

    /// Ordner gewechselt: Ein großes Dokument speichert noch, da tippt jemand in der Notiz daneben weiter.
    #[test]
    fn asks_again_after_waiting_long_for_one_of_the_pages() {
        let rounds = Cell::new(0);
        let ask = |_patience: Duration, _gave_up: &HashSet<String>| {
            rounds.set(rounds.get() + 1);
            if rounds.get() == 1 {
                std::thread::sleep(BRIEF);
            }
            vec![
                ("document".to_owned(), Outcome::Free),
                ("note".to_owned(), Outcome::Free),
            ]
        };
        assert_eq!(in_rounds(Haste::Calm, ask), Ok(()));
        assert_eq!(rounds.get(), 2);
    }

    /// Sonst endete die App nicht nach rund zehn Sekunden.
    #[test]
    fn hurries_without_a_page_that_hangs_until_someone_had_to_answer() {
        let rounds = Cell::new(0);
        let ask = |patience: Duration, gave_up: &HashSet<String>| {
            rounds.set(rounds.get() + 1);
            let hangs = gave_up.contains("hangs");
            let (expected, note) = match rounds.get() {
                1 => ((SAVE_TIMEOUT, false), Outcome::Free),
                2 => ((BRIEF, true), Outcome::FreeAfterQuestion),
                3 => ((SAVE_TIMEOUT, false), Outcome::Free),
                _ => ((BRIEF, true), Outcome::Free),
            };
            assert_eq!((patience, hangs), expected, "round {}", rounds.get());
            let mut outcomes = vec![("note".to_owned(), note)];
            if !hangs {
                std::thread::sleep(BRIEF);
                outcomes.push(("hangs".to_owned(), Outcome::GaveUp));
            }
            outcomes
        };
        assert_eq!(in_rounds(Haste::Ends, ask), Ok(()));
        assert_eq!(rounds.get(), 4);
    }

    #[test]
    fn asks_once_if_every_page_is_free_soon() {
        let rounds = Cell::new(0);
        let ask = |_patience: Duration, _gave_up: &HashSet<String>| {
            rounds.set(rounds.get() + 1);
            vec![("main".to_owned(), Outcome::Free)]
        };
        assert_eq!(in_rounds(Haste::Calm, ask), Ok(()));
        assert_eq!(rounds.get(), 1);
    }

    #[test]
    fn does_not_wait_for_a_page_that_never_saves_or_never_answers() {
        let start = Instant::now();
        let saving = |answer: mpsc::Sender<String>| say(&answer, "false");
        assert_eq!(
            wait_for_page(saving, || {}, SOON, Haste::Ends),
            Outcome::GaveUp
        );
        assert!(start.elapsed() >= SOON);
        let kept = Cell::new(None);
        wait_for_page(|answer| kept.set(Some(answer)), || {}, SOON, Haste::Ends);
        assert!(start.elapsed() < LATE);
    }

    #[test]
    fn does_not_wait_for_a_page_that_hangs_while_it_asks() {
        let start = Instant::now();
        let kept = Cell::new(None);
        let asked = Cell::new(false);
        let ask = |answer: mpsc::Sender<String>| {
            if !asked.replace(true) {
                return say(&answer, "asking");
            }
            kept.set(Some(answer));
        };
        wait_for_page(ask, || {}, SOON, Haste::Ends);
        assert!(start.elapsed() < LATE);
    }
}
