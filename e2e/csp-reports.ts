import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Was die Content-Security-Policy im E2E-Lauf verweigert hat: Die Dev-Server der Web-App schreiben jede
 * Meldung hierher (apps/web/csp-plugin.ts, SCHREIBZEUG_CSP_REPORTS). Auch eine Verweigerung, die
 * nichts bricht, worauf ein Test schaut, lässt den Lauf fehlschlagen; so laufen Policy und App nicht
 * unbemerkt auseinander.
 */
export const CSP_REPORTS = join(tmpdir(), "schreibzeug-e2e-csp-reports.jsonl");

/**
 * Der Pfad eines Bildes auf einer fremden Seite, das ein Test einfügt (pasted-pictures.spec.ts): Die
 * Engine zeigt eingefügtes HTML in einem Rahmen an, und die Policy soll das Bild dort verweigern.
 */
export const FOREIGN_PICTURE = "/fremdes-bild.png";

type Report = { "csp-report"?: Record<string, unknown> };

/** Eine Zeile je Art der Verweigerung: die Direktive, was sie blockierte, von wo, auf welcher Seite. */
export const refusals = (lines: string): string[] => [
  ...new Set(
    lines
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => (JSON.parse(line) as Report)["csp-report"] ?? {})
      .filter(
        (report) =>
          report["effective-directive"] !== "img-src" ||
          !String(report["blocked-uri"]).endsWith(FOREIGN_PICTURE),
      )
      .map((report) => {
        const at = report["source-file"] ? ` at ${report["source-file"]}:${report["line-number"]}` : "";
        return `${report["effective-directive"]} refused ${report["blocked-uri"]}${at} on ${report["document-uri"]}`;
      }),
  ),
];

/** Läuft vor den Tests (playwright.config.ts globalSetup); was sie zurückgibt, läuft nach ihnen. */
export default async function cspReports() {
  await rm(CSP_REPORTS, { force: true });
  return async () => {
    const found = refusals(await readFile(CSP_REPORTS, "utf8").catch(() => ""));
    if (found.length) throw new Error(`The Content-Security-Policy refused:\n${found.join("\n")}`);
  };
}
