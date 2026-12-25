import { describe, expect, it } from "vitest";
import type { MediaFiles } from "../src/converter";
import type { EngineWindow } from "../src/engine-types";
import { openPdfDocument, type PdfEditor } from "../src/pdf";
import { createFakeEngine } from "./fake-engine";

const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1]);
const changes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]);
const written = new Uint8Array([0x25, 0x50, 0x44, 0x46, 7]);
const image = new Uint8Array([137, 80, 78, 71]);

/** Was die API des PDF-Editors über die der anderen hinaus hat (pdf/api.js), soweit Öffnen und Speichern es brauchen. */
const pdfApi = {
  getPDFDoc: () => ({
    checkFonts: () => {},
    CollaborativeEditing: { Apply_Changes: () => {} },
    GetController: () => ({ selectedObjects: [], getSelectedObjectsBounds: () => null }),
  }),
  getDocumentRenderer: () => ({ Save: () => changes }),
  asc_setRestriction: () => {},
  asc_removeShortcuts: () => {},
  Resize: () => {},
  zoomFitToWidth: () => {},
};

/** Ein offenes PDF mit Änderungen und einem Bild auf dem Server; `answer` ist dessen Antwort darauf. */
const openWithImage = async (answer: () => Response, needsImages = false) => {
  const engine = createFakeEngine();
  const { Asc, AscCommon } = engine.window;
  Object.assign(Asc, {
    PDFEditorApi: function FakePdfApi(config: ConstructorParameters<typeof Asc.asc_docs_api>[0]) {
      return Object.assign(new Asc.asc_docs_api(config), pdfApi);
    },
    c_oAscRestrictionType: { View: 1 },
    c_oAscPdfContextMenuTypes: { Thumbnails: 1 },
    c_oAscDocumentShortcutType: {},
  });
  Object.assign(engine.window, {
    AscPDF: { CAnnotationText: { prototype: {} } },
    AscFonts: { FontPickerByCharacter: { getFontsByString: () => {} } },
    location: { href: "https://office.example.org/engine/index.html" },
    fetch: async (url: string) => (url === "/image1" ? answer() : new Response(new Uint8Array(40))),
  });
  AscCommon.g_oDocumentUrls.addUrls({ "media/image1.png": "/image1" });
  const given: unknown[] = [];
  const convert = async (media?: MediaFiles) => {
    given.push(media);
    if (needsImages) throw new Error("x2t aborted");
    return written;
  };
  const opening = openPdfDocument(engine.window as EngineWindow, {
    bytes: original,
    title: "Anhang.pdf",
    user: { id: "u1", name: "Tristan" },
    convert: async () => {
      throw new Error("A PDF is not converted.");
    },
    applyPdfChanges: async (_original, _changes, media) => convert(media),
    writePdfA: async (_pdf, _changes, _fonts, media) => convert(media),
    expectReply: async (reply) => {
      if (!reply.ok) throw new Error("Dieses Bild gibt es nicht.");
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  engine.api().emit("asc_onDocumentContentReady");
  return { editor: await opening, given };
};

const ways = [
  ["saved", async (editor: PdfEditor) => (await editor.save()).bytes],
  ["exported", (editor: PdfEditor) => editor.exportPdf?.()],
  ["exported as PDF/A", (editor: PdfEditor) => editor.exportPdf?.(true)],
] as const;

describe("the images of a PDF", () => {
  it.each(ways)("go along when it is %s", async (_way, run) => {
    const { editor, given } = await openWithImage(() => new Response(image.slice()));
    await expect(run(editor)).resolves.toEqual(written);
    expect(given).toEqual([{ "image1.png": image }]);
  });

  it.each(ways)("say why they did not load when it cannot be %s without them", async (_way, run) => {
    const { editor, given } = await openWithImage(() => new Response("{}", { status: 404 }), true);
    await expect(run(editor)).rejects.toThrow("Dieses Bild gibt es nicht.");
    // Leer, nicht der Text der Antwort: Den hielte x2t für das Bild.
    expect(given).toEqual([{ "image1.png": new Uint8Array(0) }]);
  });
});
