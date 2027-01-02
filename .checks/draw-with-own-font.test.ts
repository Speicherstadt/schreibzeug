// Der Eingriff in x2t.wasm (engine/scripts/draw-with-own-font.ts, #788) an einem kleinen Modul; am echten x2t prüft
// ihn e2e/pdf-a-fonts.spec.ts.
import { describe, expect, it } from "vitest";
import { drawWithOwnFont } from "../engine/scripts/draw-with-own-font";

const EMPTY = Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);

describe("drawWithOwnFont", () => {
  it("bricht ab, wenn x2t anders übersetzt ist", () => {
    expect(() => drawWithOwnFont(EMPTY)).toThrow("draw-with-own-font.ts");
  });
});
