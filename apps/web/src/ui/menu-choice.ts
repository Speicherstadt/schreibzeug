import type { MenuItem } from "./menu";

/**
 * Einträge, von denen höchstens einer gilt (Ausrichtung, Zoom, Sortierung): Das Menü meldet sie als
 * `menuitemradio` in einer Gruppe mit diesem Namen, nicht als Schalter, die auch zugleich an sein
 * könnten (https://www.w3.org/WAI/ARIA/apg/patterns/menubar/).
 */
export const choiceOf = (choice: string, items: MenuItem[]): MenuItem[] =>
  items.map((item) => ({ ...item, choice }));
