import { describe, expect, it, vi } from "vitest";
import type { MediaFiles } from "../src/converter";
import { type CoreEvent, type CoreState, initialCoreState } from "../src/core-state";
import { type EditorBinding, type OpenedDocument, openDocument } from "../src/document";
import type { CommonEventArgs, EngineWindow } from "../src/engine-types";
import { savePdf } from "../src/pdf";
import { createFakeEngine, type FakeApi } from "./fake-engine";

const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1]);
const changes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]);
const written = new Uint8Array([0x25, 0x50, 0x44, 0x46, 7]);
const image = new Uint8Array([137, 80, 78, 71]);

/**
 * Eine offene PDF-Datei mit Änderungen und einem Bild auf dem Server; `answer` ist dessen Antwort darauf. Der Editor
 * ist nur so weit nachgebaut, wie Speichern und Export ihn brauchen: Was der echte beim Öffnen einrichtet, spielt
 * hier keine Rolle.
 */
const openWithImage = async (answer: () => Response, needsImages = false) => {
  const engine = createFakeEngine();
  Object.assign(engine.window, {
    location: { href: "https://office.example.org/engine/index.html" },
    fetch: async (url: string) => (url === "/image1" ? answer() : new Response(new Uint8Array(40))),
  });
  engine.window.AscCommon.g_oDocumentUrls.addUrls({ "media/image1.png": "/image1" });
  const given: unknown[] = [];
  const write = async (media?: MediaFiles) => {
    given.push(media);
    if (needsImages) throw new Error("x2t aborted");
    return written;
  };
  const binding: EditorBinding<
    EngineWindow,
    CommonEventArgs,
    FakeApi,
    CoreState,
    CoreEvent,
    Record<string, never>
  > = {
    format: "pdf",
    createApi: () => new engine.window.Asc.asc_docs_api({}) as unknown as FakeApi,
    initialState: initialCoreState,
    reduce: (state) => state,
    events: () => ({}),
    setup: () => ({}),
    contentReady: () => {},
    resize: () => {},
    markUnchanged: () => {},
    saveFile: (_api, options, withMedia) =>
      savePdf({ getDocumentRenderer: () => ({ Save: () => changes }) } as never, options, withMedia),
    pdfA: async (_api, _options, _fonts, media) => write(media),
  };
  const opening = openDocument(
    engine.window,
    {
      bytes: original,
      title: "Anhang.pdf",
      user: { id: "u1", name: "Anna" },
      convert: async () => {
        throw new Error("Ein PDF wird nicht umgewandelt.");
      },
      applyPdfChanges: async (_original, _changes, media) => write(media),
      expectReply: async (reply) => {
        if (!reply.ok) throw new Error("Dieses Bild gibt es nicht.");
      },
    },
    binding,
  );
  await vi.waitFor(() => engine.api().emit("asc_onDocumentContentReady"));
  return { editor: await opening, given };
};

const ways = [
  ["saved", async (editor: OpenedDocument<CoreState>) => (await editor.save()).bytes],
  ["exported", (editor: OpenedDocument<CoreState>) => editor.exportPdf?.()],
  ["exported as PDF/A", (editor: OpenedDocument<CoreState>) => editor.exportPdf?.(true)],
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
