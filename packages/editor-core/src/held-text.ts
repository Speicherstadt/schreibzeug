import type { Held } from "./held-input";

/** Text, den der Browser ins Eingabefeld geschrieben hat, und wie viele Zeichen er dafür löschte. */
export type Written = { removed: number; text: string };

/** Was sich von `before` zu `after` geändert hat; alles ab der ersten anderen Stelle gilt als neu. */
export const changeOf = (before: string, after: string): Written => {
  const [old, now] = [[...before], [...after]];
  const different = old.findIndex((char, index) => char !== now[index]);
  const kept = different === -1 ? old.length : different;
  return { removed: old.length - kept, text: now.slice(kept).join("") };
};

const KEY_TEXT: Partial<Record<string, string>> = { Enter: "\n", Tab: "\t" };

/** Was jemand getippt hat, solange die Engine nichts annahm, als Text zum Kopieren (held-input.ts). */
export const typedText = (held: readonly Held[]): string =>
  held
    .reduce<string[]>((typed, each) => {
      if (each.type === "composed") return [...typed, ...each.value];
      if (each.type === "text")
        return [...typed.slice(0, Math.max(0, typed.length - each.removed)), ...each.text];
      if (each.type !== "key") return typed;
      return each.event.key === "Backspace"
        ? typed.slice(0, -1)
        : [...typed, ...(KEY_TEXT[each.event.key] ?? "")];
    }, [])
    .join("");
