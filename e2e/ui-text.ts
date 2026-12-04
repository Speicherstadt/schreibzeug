/**
 * The interface's English texts for the pictures (screenshots.shot.ts), read from the messages
 * (apps/web/messages/en.json), so a changed wording does not break them.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const texts = JSON.parse(
  readFileSync(join(import.meta.dirname, "../apps/web/messages/en.json"), "utf8"),
) as Record<string, string>;

/** The English text of a message, with `{name}` and the like filled in. */
export const en = (key: string, params: Record<string, string> = {}): string => {
  const text = texts[key];
  if (text === undefined) throw new Error(`No message ${key} in en.json.`);
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole);
};
