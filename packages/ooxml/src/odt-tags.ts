/** Attribute dürfen `>` enthalten, `<` aber nie: So endet die Suche immer am nächsten Tag. */
export const ATTRIBUTES = `(?:[^<>"']|"[^<"]*"|'[^<']*')*`;

/** Liest ein Attribut mit seinen Anführungszeichen. */
export const attribute = (name: string) => {
  const pattern = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*')`);
  return (attributes: string): string | undefined => pattern.exec(attributes)?.[1];
};

export const unquoted = (value: string | undefined): string | undefined => value?.slice(1, -1);
