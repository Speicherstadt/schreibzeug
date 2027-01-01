//! The app's own texts in German and English: the folder dialog, the errors the start page shows,
//! the name of the documents folder and the macOS menu. The start page decides the language from
//! the system's (apps/desktop/src/texts.ts localeOf) and tells the app (set_locale); until then it
//! is English.

use std::path::Path;
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Locale {
    De,
    #[default]
    En,
}

/// The language the start page names ("de" or "en"); English for anything else.
pub fn locale_of(tag: &str) -> Locale {
    if tag == "de" {
        Locale::De
    } else {
        Locale::En
    }
}

/// The language the app speaks now.
#[derive(Default)]
pub struct Current(Mutex<Locale>);

impl Current {
    pub fn get(&self) -> Locale {
        self.0.lock().map(|locale| *locale).unwrap_or_default()
    }

    pub fn set(&self, locale: Locale) {
        if let Ok(mut current) = self.0.lock() {
            *current = locale;
        }
    }
}

/// The macOS menu bar; elsewhere the menu is the web app's (windows.rs desktop_action).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct MenuTexts {
    pub work_locally: &'static str,
    pub choose_folder: &'static str,
    pub choose_server: &'static str,
    pub quit: &'static str,
    pub edit: &'static str,
    pub undo: &'static str,
    pub redo: &'static str,
    pub cut: &'static str,
    pub copy: &'static str,
    pub paste: &'static str,
    pub select_all: &'static str,
}

pub struct Texts {
    pub folder_dialog: &'static str,
    /// What the app calls the system's documents folder, which Windows and macOS show in the
    /// system's language while it is called "Documents" on disk.
    pub documents: &'static str,
    pub file_unopenable: &'static str,
    pub local_not_started: &'static str,
    /// Another folder would have closed a window whose file could not be saved, and the person stayed.
    pub folder_kept: &'static str,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub menu: MenuTexts,
}

const GERMAN: Texts = Texts {
    folder_dialog: "Ordner für deine Dateien",
    documents: "Dokumente",
    file_unopenable: "Diese Datei lässt sich nicht öffnen.",
    local_not_started: "Der lokale Server ist nicht gestartet.",
    folder_kept: "Der Ordner wurde nicht gewechselt: In einem anderen Fenster ist noch etwas nicht gespeichert. Speichere oder schließe es und wähle den Ordner dann noch einmal.",
    menu: MenuTexts {
        work_locally: "Auf diesem Computer",
        choose_folder: "Ordner wählen …",
        choose_server: "Mit Server verbinden …",
        quit: "Beenden",
        edit: "Bearbeiten",
        undo: "Rückgängig",
        redo: "Wiederholen",
        cut: "Ausschneiden",
        copy: "Kopieren",
        paste: "Einfügen",
        select_all: "Alles auswählen",
    },
};

const ENGLISH: Texts = Texts {
    folder_dialog: "Folder for your files",
    documents: "Documents",
    file_unopenable: "This file cannot be opened.",
    local_not_started: "The local server did not start.",
    folder_kept: "The folder was not changed: another window has changes that are not saved. Save or close them, then choose the folder again.",
    menu: MenuTexts {
        work_locally: "On this computer",
        choose_folder: "Choose folder…",
        choose_server: "Connect to server…",
        quit: "Quit",
        edit: "Edit",
        undo: "Undo",
        redo: "Redo",
        cut: "Cut",
        copy: "Copy",
        paste: "Paste",
        select_all: "Select all",
    },
};

pub fn texts(locale: Locale) -> &'static Texts {
    match locale {
        Locale::De => &GERMAN,
        Locale::En => &ENGLISH,
    }
}

/// What the person sees when the file's folder cannot be read; macOS keeps mail attachments in a
/// folder only Mail may read, which fails with "Operation not permitted".
pub fn unreadable_folder(locale: Locale, folder: &Path, error: &std::io::Error) -> String {
    let folder = folder.display();
    match locale {
        Locale::De => format!(
            "Der Ordner {folder} lässt sich nicht lesen ({error}). Speichere die Datei an einem \
             anderen Ort, zum Beispiel in Dokumente, und öffne sie von dort."
        ),
        Locale::En => format!(
            "The folder {folder} cannot be read ({error}). Save the file somewhere else, for \
             example in Documents, and open it from there."
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speaks_german_only_when_the_page_does() {
        assert_eq!(locale_of("de"), Locale::De);
        assert_eq!(locale_of("en"), Locale::En);
        assert_eq!(locale_of("fr"), Locale::En);
        let current = Current::default();
        assert_eq!(current.get(), Locale::En);
        current.set(Locale::De);
        assert_eq!(current.get(), Locale::De);
    }

    #[test]
    fn has_the_texts_in_both_languages() {
        assert_eq!(texts(Locale::De).folder_dialog, "Ordner für deine Dateien");
        assert_eq!(texts(Locale::En).folder_dialog, "Folder for your files");
        assert_eq!(texts(Locale::En).documents, "Documents");
        assert_eq!(texts(Locale::De).menu.paste, "Einfügen");
        assert_eq!(texts(Locale::En).menu.paste, "Paste");
    }

    #[test]
    fn explains_an_unreadable_folder() {
        let error = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let german = unreadable_folder(Locale::De, Path::new("/x/Mail"), &error);
        assert!(german.starts_with("Der Ordner /x/Mail lässt sich nicht lesen"));
        let english = unreadable_folder(Locale::En, Path::new("/x/Mail"), &error);
        assert!(english.starts_with("The folder /x/Mail cannot be read"));
        assert!(english.ends_with("for example in Documents, and open it from there."));
    }
}
