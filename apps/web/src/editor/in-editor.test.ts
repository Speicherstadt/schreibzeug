import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectOk, messageOf, ownFailure } from "../api/client";
import { overwriteGetLocale } from "../paraglide/runtime";
import { inEditor, readPicked } from "./in-editor";

const said = (step: () => unknown) => inEditor(step).then(() => "nichts", messageOf);
const fail = (error: unknown) => () => {
  throw error;
};

const logged = vi.spyOn(console, "error");
beforeEach(() => {
  logged.mockReset();
});
afterEach(() => overwriteGetLocale(() => "de"));

describe("inEditor", () => {
  it.each([
    new Error("The converter stopped: Aborted(missing function)"),
    new Error("The engine failed."),
    new TypeError("Cannot read properties of undefined (reading 'Save')"),
    "x",
  ])("keeps %s for the console and says it in words for the person", async (technical) => {
    expect(await said(fail(technical))).toBe(
      "Im Editor ist ein Fehler aufgetreten. Versuche es noch einmal.",
    );
    overwriteGetLocale(() => "en");
    expect(await said(() => Promise.reject(technical))).toBe(
      "Something went wrong in the editor. Try again.",
    );
    expect(logged.mock.calls).toEqual([[technical], [technical]]);
  });

  it("leaves what the server said, a request without an answer and the app's own words as they are", async () => {
    const refused = Promise.resolve(
      new Response(JSON.stringify({ error: { kind: "internal", message: "Gestört." } }), { status: 500 }),
    );
    expect(await said(() => expectOk(refused))).toBe("Gestört.");
    expect(await said(fail(new TypeError("Failed to fetch")))).toBe("Der Server ist nicht erreichbar.");
    expect(await said(fail(ownFailure("Kein Empfänger.")))).toBe("Kein Empfänger.");
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("readPicked", () => {
  it("says that a file is gone, not that the server cannot be reached", async () => {
    const file = new File(["a"], "a.csv");
    expect([...(await readPicked(file))]).toEqual([97]);
    file.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError"));
    expect(await readPicked(file).then(() => "nichts", messageOf)).toBe(
      "Die Datei ließ sich nicht öffnen. Vielleicht wurde sie verschoben oder gelöscht. Wähle sie noch einmal aus.",
    );
  });
});
