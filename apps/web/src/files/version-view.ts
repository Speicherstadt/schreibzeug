import type { VersionAuthor } from "@schreibzeug/files-api";
import { m } from "../paraglide/messages";

/**
 * Die Version, die ein Link öffnet (`/edit/:id?version=n`); ohne gültige Nummer öffnet der Editor
 * die neueste.
 */
export const versionParamOf = (search: string): number | undefined => {
  const value = new URLSearchParams(search).get("version") ?? "";
  return /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
};

/**
 * Wer eine Version gespeichert hat, wie die Oberfläche es zeigt; ohne Namen, wenn der Server ihn
 * nicht nennt (das Konto hat die Datei nicht mehr, oder es ist gelöscht). Null für Versionen ohne Autor.
 */
export const authorLabel = (author: VersionAuthor | undefined): string | null => {
  if (!author) return null;
  const unnamed = author.deleted ? m.version_view_author_deleted() : m.version_view_author_unknown();
  const name = author.name ?? unnamed;
  return author.token ? m.version_view_author_token({ name }) : name;
};
