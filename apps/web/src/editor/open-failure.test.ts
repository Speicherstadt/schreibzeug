import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownFailure } from "../api/client";
import { whyNotOpened } from "./open-failure";

describe("whyNotOpened", () => {
  const ask = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal("fetch", ask);
    vi.spyOn(console, "error").mockImplementation(() => {});
    ask.mockResolvedValue(new Response(""));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("gibt der Datei erst die Schuld, wenn alles andere geladen ist", async () => {
    const said = (text: string) => whyNotOpened(new Error(text), "word");
    const incomplete =
      "Die Datei ließ sich nicht öffnen. Die Seite hat im Browser nicht vollständig geladen. Lade sie neu.";
    for (const text of [
      "The editor engine is missing. Run `bun run engine:prepare`.",
      "The editor engine is missing a script.",
      "The editor engine did not load in time.",
      "The document did not open in time.",
      "The engine reported error -24.",
      "The engine reported error -26.",
    ])
      expect(await said(text)).toBe(incomplete);
    for (const text of ["The engine reported error -85.", "The engine reported error -260.", "x2t stopped"])
      expect(await said(text)).toBe(
        "Die Datei ließ sich nicht öffnen. Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.",
      );
  });

  // sdkjs common/errorCodes.js: getrennt, Zugriff entzogen, weggeschickt, abgemeldet; beim Laden kritisch (common/apiBase.js).
  it.each([-18, -23, -100, -120])(
    "gibt der Datei nicht die Schuld am Ende der Verbindung (%i)",
    async (id) => {
      expect(await whyNotOpened(new Error(`The engine reported error ${id}.`), "word")).toBe(
        "Die Datei ließ sich nicht öffnen. Die Seite hat im Browser nicht vollständig geladen. Lade sie neu.",
      );
    },
  );

  it("fragt auch bei einem Fehler der Datei erst, ob der Server antwortet", async () => {
    ask.mockRejectedValue(new DOMException("signal timed out", "TimeoutError"));
    expect(await whyNotOpened(new Error("The engine reported error -85."), "pdf")).toBe(
      "Die Datei ließ sich nicht öffnen. Der Server ist nicht erreichbar. Lade die Seite später neu.",
    );
  });

  it("lässt stehen, was die App selbst schon weiß", async () => {
    const known = ownFailure("Ein BMP-Bild ist zu groß. Speichere es als PNG.");
    expect(await whyNotOpened(known, "word")).toBe(
      "Die Datei ließ sich nicht öffnen. Ein BMP-Bild ist zu groß. Speichere es als PNG.",
    );
    expect(ask).not.toHaveBeenCalled();
  });
});
