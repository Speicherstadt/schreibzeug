/**
 * The interface's texts for the pictures (screenshots.shot.ts), read from the messages (apps/web/messages), so a
 * changed wording does not break them. `bun run screenshots` takes them in English, then in German.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The language of this run's pictures. */
export const PICTURE_LANGUAGE = process.env.SCREENSHOT_LANG === "de" ? "de" : "en";
/** The browser's locale for it: the app takes its language from there (project.inlang). */
export const PICTURE_LOCALE = { de: "de-DE", en: "en-US" }[PICTURE_LANGUAGE];

const texts = JSON.parse(
  readFileSync(join(import.meta.dirname, `../apps/web/messages/${PICTURE_LANGUAGE}.json`), "utf8"),
) as Record<string, string>;

/** A message as the pictured app shows it, with `{name}` and the like filled in. */
export const ui = (key: string, params: Record<string, string> = {}): string => {
  const text = texts[key];
  if (text === undefined) throw new Error(`No message ${key} in ${PICTURE_LANGUAGE}.json.`);
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole);
};
