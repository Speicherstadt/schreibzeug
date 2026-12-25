/** Attribute dürfen `>` enthalten, `<` aber nie: So endet die Suche immer am nächsten Tag. */
export const ATTRIBUTES = `(?:[^<>"']|"[^<"]*"|'[^<']*')*`;

/** Liest ein Attribut mit seinen Anführungszeichen, vom Anfang an: Im Wert eines anderen könnte es auch stehen. */
export const attribute = (name: string) => {
  const pattern = new RegExp(
    `^(?:\\s+[^\\s=]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*?\\s+${name}\\s*=\\s*("[^"]*"|'[^']*')`,
  );
  return (attributes: string): string | undefined => pattern.exec(attributes)?.[1];
};

export const unquoted = (value: string | undefined): string | undefined => value?.slice(1, -1);
