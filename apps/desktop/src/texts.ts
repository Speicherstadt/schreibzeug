/**
 * The start page's texts in German and English. The page speaks German when the system's language
 * is German and English otherwise. The web app (apps/web, Paraglide) takes German or English from
 * the same browser languages too, but falls back to German (its baseLocale) when neither is listed.
 * index.html carries the English texts, so the page reads right before the script runs.
 */

export type Locale = "de" | "en";

/**
 * The first of the preferred languages the page has texts for, English when there is none. The
 * webview reports the system's languages: Chromium (CEF) on Linux takes them from LANG and the
 * like, WebView2 and WebKit from the system's settings.
 */
export const localeOf = (languages: readonly string[]): Locale => {
  const known = languages
    .map((language) => language.toLowerCase().split("-")[0])
    .find((language) => language === "de" || language === "en");
  return known === "de" ? "de" : "en";
};

const de = {
  localTitle: "Auf diesem Computer",
  folderBefore: "Die Dateien im Ordner",
  folderAfter: ", ohne Server.",
  openLocal: "Öffnen",
  changeFolder: "Ordner ändern …",
  serverTitle: "Mit einem Schreibzeug-Server",
  serverLabel: "Adresse des Servers",
  connect: "Verbinden",
  recent: "Zuletzt verbunden",
  documents: "Dokumente",
  notAnAddress: "Das ist keine Web-Adresse.",
  noServer: (url: string) => `Unter ${url} antwortet kein Server.`,
  localFailed: (error: string) => `Die Dateien auf diesem Computer lassen sich nicht öffnen: ${error}`,
};

export type Texts = typeof de;

const en: Texts = {
  localTitle: "On this computer",
  folderBefore: "The files in the folder",
  folderAfter: ", without a server.",
  openLocal: "Open",
  changeFolder: "Change folder…",
  serverTitle: "With a Schreibzeug server",
  serverLabel: "Server address",
  connect: "Connect",
  recent: "Recently connected",
  documents: "Documents",
  notAnAddress: "That is not a web address.",
  noServer: (url) => `No server answers at ${url}.`,
  localFailed: (error) => `The files on this computer cannot be opened: ${error}`,
};

export const TEXTS: Record<Locale, Texts> = { de, en };

/** The keys of the texts that are plain words, which index.html names in data-text and data-label. */
type Label = { [Key in keyof Texts]: Texts[Key] extends string ? Key : never }[keyof Texts];

const isLabel = (key: string | undefined): key is Label =>
  key !== undefined && typeof (de as Record<string, unknown>)[key] === "string";

/**
 * Puts the texts into the page: an element's text for data-text, its aria-label for data-label.
 * Returns the keys the page names that have no text, which the tests expect to be none.
 */
export const applyTexts = (root: ParentNode, texts: Texts): string[] => {
  const textMissing = Array.from(root.querySelectorAll<HTMLElement>("[data-text]")).flatMap((element) => {
    const key = element.dataset.text;
    if (!isLabel(key)) return [key ?? ""];
    element.textContent = texts[key];
    return [];
  });
  const labelMissing = Array.from(root.querySelectorAll<HTMLElement>("[data-label]")).flatMap((element) => {
    const key = element.dataset.label;
    if (!isLabel(key)) return [key ?? ""];
    element.setAttribute("aria-label", texts[key]);
    return [];
  });
  return [...textMissing, ...labelMissing];
};
