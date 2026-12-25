import type { Held } from "./held-input";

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
