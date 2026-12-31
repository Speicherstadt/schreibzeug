import { describe, expect, it } from "vitest";
import { type CoreState, initialCoreState } from "../src/core-state";
import { type EditorBinding, type OpenOptions, openDocument } from "../src/document";
import type { CommonEventArgs, EngineApiBase, EngineWindow } from "../src/engine-types";
import { savePdfA } from "../src/pdf-a";
import { savePdf } from "../src/pdf-saving";
import type { PdfEngineApi } from "../src/pdf-types";
import { createFakeEngine } from "./fake-engine";

const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1]);
const changes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]);
const picture = new Uint8Array([137, 80, 78, 71]);

const pdfApi = {
  getDocumentRenderer: () => ({ Save: () => changes }),
  getPDFDoc: () => ({
    History: { Points: [{ Items: ["Bild"] }], Index: 0 },
    CollaborativeEditing: { CoHistory: { Changes: [] } },
  }),
} as unknown as PdfEngineApi;

type Binding = EditorBinding<
  EngineWindow,
  CommonEventArgs,
  EngineApiBase<CommonEventArgs>,
  CoreState,
  { type: string },
  object
>;

/** What the images of a PDF pass through (document.ts), with nothing of the PDF editor itself. */
const binding: Binding = {
  format: "pdf",
  createApi: (win) =>
    new (
      win as unknown as { Asc: { asc_docs_api: new (config: object) => EngineApiBase<CommonEventArgs> } }
    ).Asc.asc_docs_api({}),
  initialState: initialCoreState,
  reduce: (state) => state,
  events: () => ({}),
  setup: () => ({}),
  contentReady: () => {},
  resize: () => {},
  markUnchanged: () => {},
  saveFile: (_api, options, withMedia) => savePdf(pdfApi, options, withMedia),
  pdfA: (_api, options, fonts, media) => savePdfA(pdfApi, options, fonts, media),
};

/** An open PDF with an image added to it, the server's answer for it, and a converter that may need it. */
const openWithImage = async (image: () => Response, needsImages = false) => {
  const engine = createFakeEngine();
  const given: unknown[] = [];
  const answer = (media: unknown) => {
    given.push(media);
    if (needsImages) throw new Error("x2t aborted");
    return new Uint8Array([7]);
  };
  const options = {
    bytes: original,
    title: "Formular.pdf",
    user: { id: "u1", name: "Tristan" },
    convert: async () => ({ bytes: original, media: {} }),
    applyPdfChanges: async (_bytes, _changes, media) => answer(media),
    writePdfA: async (_bytes, _changes, _fonts, media) => answer(media),
    expectReply: async (reply) => {
      if (!reply.ok) throw new Error("Dieses Bild gibt es nicht.");
    },
  } satisfies OpenOptions;
  Object.assign(engine.window, {
    location: { href: "https://office.example.org/engine/index.html" },
    fetch: async (url: string) => (url.endsWith("/abc.png") ? image() : new Response(new Uint8Array(40))),
  });
  const opening = openDocument(engine.window, options, binding);
  await new Promise((resolve) => setTimeout(resolve, 0));
  engine.api().emit("asc_onDocumentContentReady");
  const editor = await opening;
  engine.window.AscCommon.g_oDocumentUrls.addUrls({
    "media/abc.png": "https://office.example.org/api/files/f1/media/abc.png",
  });
  return { editor, given };
};

describe("the images of a PDF", () => {
  const ways = [
    ["save", false],
    ["PDF/A", true],
  ] as const;

  it.each(ways)("go along into its %s", async (_way, pdfa) => {
    const { editor, given } = await openWithImage(() => new Response(picture));
    await (pdfa ? editor.exportPdf?.(true) : editor.save());
    expect(given).toEqual([expect.objectContaining({ "abc.png": picture })]);
  });

  it.each(ways)("say for its %s why one did not load", async (_way, pdfa) => {
    const { editor, given } = await openWithImage(() => new Response("{}", { status: 404 }), true);
    await expect(pdfa ? editor.exportPdf?.(true) : editor.save()).rejects.toThrow(
      "Dieses Bild gibt es nicht.",
    );
    expect(given).toEqual([expect.objectContaining({ "abc.png": new Uint8Array(0) })]);
  });
});
