/**
 * Die Elemente, die `pattern` findet. Seine letzte Gruppe ist das Ende, etwa `(</si>|$)`: Ein Element ohne Ende passt
 * bis zum Schluss und zählt nicht. Sonst suchte jeder weitere Anfang den ganzen Rest noch einmal ab, und kaputtes XML
 * zu lesen dauerte quadratisch lange. In den Tags steht aus demselben Grund `[^<>]*`: Ein `<` gibt es in Attributen
 * nicht (XML 1.0, 2.3 und 3.1).
 */
export const closedMatches = (xml: string, pattern: RegExp): RegExpExecArray[] =>
  [...xml.matchAll(pattern)].filter((match) => match.at(-1) !== "");
