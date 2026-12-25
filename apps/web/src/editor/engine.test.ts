import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { m } from "../paraglide/messages";
import { newConverter } from "./engine";

type Asked = { id: number; media: Record<string, Uint8Array> };

/** Ein Konverter, der auf ein Bild verweist, das er nicht in die Datei legt, wie x2t bei der Füllung eines Diagramms. */
class LosingWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage({ id, media }: Asked) {
    const standIn = media["image1.svg"] ?? new Uint8Array();
    const bytes = zipSync({
      "ppt/charts/_rels/chart1.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Target="../media/image9.png"/></Relationships>',
      ),
      "ppt/media/image1.svg": standIn,
      "ppt/media/media1.svg": standIn,
    });
    queueMicrotask(() => this.onmessage?.({ data: { id, bytes } }));
  }
  terminate() {}
}

afterEach(() => vi.unstubAllGlobals());

describe("newConverter", () => {
  it("says in the reader's language that a picture would be lost", async () => {
    vi.stubGlobal("Worker", LosingWorker);
    const saving = newConverter().convert(new Uint8Array(), "bin", "pptx", {
      "image1.svg": strToU8("<svg/>"),
    });
    await expect(saving).rejects.toThrow(m.engine_picture_lost());
  });
});
