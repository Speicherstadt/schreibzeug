//! Die Fragerunden über alle Fenster (asking.rs fragt eines): Während eine Seite lange speichert oder die Person
//! fragt, kann in einem anderen Fenster jemand weitertippen.

use std::collections::HashSet;
use std::time::{Duration, Instant};

use crate::asking::{Haste, Outcome, SAVE_TIMEOUT};

/// Dauert eine Runde länger, folgt noch eine; so viel Zeit hat diese mindestens.
const BRIEF: Duration = Duration::from_secs(1);

/// Fragt mit `ask` alle Seiten zugleich, so lange geduldig und ohne die genannten. Scheitert mit den Namen der
/// Fenster, in denen die Person bleibt. Hat eine Seite gefragt oder lange gespeichert, folgt noch eine Runde,
/// nach langem Speichern nur eine: Ein Dokument ohne Verbindung speichert in jeder neu (apps/web leave-source.ts).
/// Endet die App, gilt ihre Frist für alle Runden seit dem Anfang oder dem letzten Dialog zusammen.
pub fn in_rounds(
    haste: Haste,
    ask: impl Fn(Duration, &HashSet<String>) -> Vec<(String, Outcome)>,
) -> Result<(), Vec<String>> {
    let mut patience = haste.patience();
    let mut since = Instant::now();
    let mut gave_up = HashSet::new();
    let mut is_last = false;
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
        let dialogs = outcomes.iter().filter_map(|(_, outcome)| match outcome {
            Outcome::FreeAfterQuestion(until) => Some(*until),
            _ => None,
        });
        if let Some(until) = dialogs.max() {
            since = until;
            gave_up.clear();
            is_last = false;
        } else if is_last || start.elapsed() < BRIEF {
            return Ok(());
        } else {
            gave_up.extend(labels_of(Outcome::GaveUp));
            is_last = true;
        }
        patience = match haste {
            Haste::Ends => SAVE_TIMEOUT.saturating_sub(since.elapsed()).max(BRIEF),
            Haste::Calm => haste.patience(),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Mehr Runden braucht kein Ablauf hier.
    const TOO_MANY: usize = 6;

    /// Spielt die Runden durch: `round` bekommt ihre Nummer ab 1 und ergibt, wie es für „note“ und „document“
    /// ausgeht. Ergibt je Runde die Geduld und ob „document“ ausgelassen wurde.
    fn rounds_of(
        haste: Haste,
        round: impl Fn(usize) -> (Outcome, Outcome),
    ) -> Vec<(Duration, bool)> {
        let asked = RefCell::new(Vec::new());
        let ask = |patience: Duration, gave_up: &HashSet<String>| {
            let is_left_out = gave_up.contains("document");
            asked.borrow_mut().push((patience, is_left_out));
            let number = asked.borrow().len();
            assert!(number < TOO_MANY, "still asking in round {number}");
            let (note, document) = round(number);
            let note = ("note".to_owned(), note);
            if is_left_out {
                return vec![note];
            }
            vec![note, ("document".to_owned(), document)]
        };
        assert_eq!(in_rounds(haste, ask), Ok(()));
        asked.into_inner()
    }

    #[test]
    fn asks_once_if_every_page_is_free_soon() {
        let rounds = rounds_of(Haste::Calm, |_| (Outcome::Free, Outcome::Free));
        assert_eq!(rounds.len(), 1);
    }

    /// Ordner gewechselt: Ein großes Dokument speichert noch, da tippt jemand in der Notiz daneben weiter.
    #[test]
    fn asks_again_after_waiting_long_for_one_of_the_pages() {
        let rounds = rounds_of(Haste::Calm, |number| {
            if number == 1 {
                std::thread::sleep(BRIEF);
            }
            (Outcome::Free, Outcome::Free)
        });
        assert_eq!(rounds.len(), 2);
    }

    /// Schweigt das Relay, gilt ein Dokument auch nach dem Speichern als geändert (apps/web leave-source.ts
    /// `isUnsure`) und speichert in jeder Runde neu.
    #[test]
    fn comes_to_an_end_although_a_page_saves_anew_in_each_round() {
        let rounds = rounds_of(Haste::Calm, |_| {
            std::thread::sleep(BRIEF);
            (Outcome::Free, Outcome::Free)
        });
        assert_eq!(rounds.len(), 2);
    }

    #[test]
    fn gives_the_next_round_what_is_left_of_the_limit_if_the_app_ends() {
        let rounds = rounds_of(Haste::Ends, |number| {
            if number == 1 {
                std::thread::sleep(BRIEF);
            }
            (Outcome::Free, Outcome::GaveUp)
        });
        assert_eq!(rounds.len(), 2);
        let (left, is_left_out) = rounds[1];
        assert!(is_left_out);
        assert!(
            left > SAVE_TIMEOUT - BRIEF * 2 && left <= SAVE_TIMEOUT - BRIEF,
            "{left:?}"
        );
    }

    /// Sonst endete die App nicht rund zehn Sekunden nach der letzten Antwort der Person.
    #[test]
    fn counts_the_limit_from_the_last_answer_and_asks_every_page_again() {
        let answered = Instant::now();
        let rounds = rounds_of(Haste::Ends, |number| {
            if number > 1 {
                return (Outcome::Free, Outcome::Free);
            }
            std::thread::sleep(BRIEF);
            (Outcome::FreeAfterQuestion(answered), Outcome::GaveUp)
        });
        assert_eq!(rounds.len(), 2);
        let (left, is_left_out) = rounds[1];
        assert!(!is_left_out);
        assert!(
            left > SAVE_TIMEOUT - BRIEF * 2 && left <= SAVE_TIMEOUT - BRIEF,
            "{left:?}"
        );
    }

    /// Eine Seite hängt, seit sie gefragt hat: Die Frist ist vorbei, für die anderen bleibt eine Sekunde.
    #[test]
    fn leaves_a_second_for_what_was_typed_while_the_limit_ran_out() {
        let Some(long_ago) = Instant::now().checked_sub(SAVE_TIMEOUT) else {
            return;
        };
        let rounds = rounds_of(Haste::Ends, |number| match number {
            1 => (Outcome::Free, Outcome::FreeAfterQuestion(long_ago)),
            _ => (Outcome::Free, Outcome::Free),
        });
        assert_eq!(rounds, [(SAVE_TIMEOUT, false), (BRIEF, false)]);
    }
}
