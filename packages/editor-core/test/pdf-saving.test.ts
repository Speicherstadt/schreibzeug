import { describe, expect, it } from "vitest";
import type { OpenOptions } from "../src/document";
import { savePdf } from "../src/pdf-saving";
import type { PdfEngineApi } from "../src/pdf-types";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const original = bytesOf("%PDF-1.7 /ByteRange [0 1 2 3]");
const unsigned = bytesOf("%PDF-1.7");
const changes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]);
const written = new Uint8Array([7]);
const media = { "image1.png": new Uint8Array([1]) };

type Step = { Items: unknown[] };
type History = { own?: Step[]; undone?: number; sent?: unknown[] };

/** Speichert aus einer Engine mit diesem Verlauf; `onSave` läuft, während sie die Änderungen aufnimmt. */
const saving = async (
  { own = [], undone = 0, sent = [] }: History,
  onSave: (points: Step[]) => void = () => {},
  bytes = original,
) => {
  const points = [...own];
  const api = {
    getDocumentRenderer: () => ({
      Save: () => {
        onSave(points);
        return changes;
      },
    }),
    getPDFDoc: () => ({
      History: {
        Points: points,
        get Index() {
          return points.length - 1 - undone;
        },
      },
      CollaborativeEditing: { CoHistory: { Changes: sent } },
    }),
  } as unknown as PdfEngineApi;
  const applied: unknown[][] = [];
  const options = {
    bytes,
    applyPdfChanges: async (...given: unknown[]) => {
      applied.push(given);
      return written;
    },
  } as unknown as OpenOptions;
  return { saved: await savePdf(api, options, (convert) => convert(media)), applied };
};

describe("savePdf", () => {
  it.each([
    ["not sent yet", { own: [{ Items: ["Feld"] }] }],
    ["sent, by anyone", { sent: ["Feld"] }],
  ])("writes changes into the file it opened: %s", async (_, history) => {
    expect(await saving(history)).toEqual({ saved: written, applied: [[original, changes, media]] });
  });

  it("writes what the save itself takes over from an open field", async () => {
    const { saved } = await saving({}, (points) => points.push({ Items: ["Feld"] }));
    expect(saved).toBe(written);
  });

  // Die Engine liefert auch ohne Änderung etwas (pdf/src/viewer.js Save); eine Signatur deckte es nicht ab (#726).
  it.each([
    ["nothing done", {}],
    ["a step without a change", { own: [{ Items: [] }] }],
    ["everything undone", { own: [{ Items: ["Feld"] }], undone: 1 }],
  ])("keeps a signed file as it is without changes: %s", async (_, history) => {
    const { saved, applied } = await saving(history);
    expect(saved).toBe(original);
    expect(applied).toEqual([]);
  });

  it("keeps a file as it is when the engine has nothing for it", async () => {
    const api = { getDocumentRenderer: () => ({ Save: () => null }) } as unknown as PdfEngineApi;
    const options = { bytes: unsigned } as unknown as OpenOptions;
    expect(await savePdf(api, options, (convert) => convert(media))).toBe(unsigned);
  });

  // „Digital signieren“ braucht ein sauberes Dateiende, das x2t anhängt (ISO 32000-1 7.5.5).
  it("writes what the engine has for a file nobody has signed, also without changes", async () => {
    expect((await saving({}, undefined, unsigned)).saved).toBe(written);
  });
});
