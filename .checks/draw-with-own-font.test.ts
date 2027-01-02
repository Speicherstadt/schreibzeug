// Der Eingriff in x2t.wasm (engine/scripts/draw-with-own-font.ts, #788) an der Stelle, wie sie in x2t v9.3.2+4 steht;
// am echten x2t prüft ihn e2e/pdf-a-fonts.spec.ts.
import { describe, expect, it } from "vitest";
import { drawWithOwnFont } from "../engine/scripts/draw-with-own-font";

/** x2t.wasm ab 0x3def45, nach keep-pdf-strings.ts und write-pdf-author.ts. */
const PLACE = Buffer.from(
  "20002c00d30341004e0440200620002802d003360230200620002902c8033703280c010b200641286a20002802c80320002802cc0310b601" +
    "0b200620002b03e003390320200620002802f00336021c20064280808080808080a9c00037031020064280808080808080a9c00037030820" +
    "07ad200641286aad200641206aad2006411c6aad200641106aad200641086aad4200420042004200420042004200420042004200200728" +
    "020028029001110000a71a",
  "hex",
);

/** Ein Modul, das die Stelle so oft enthält, in einem eigenen Abschnitt „x“, den WebAssembly nicht liest. */
const moduleWith = (count: number) => {
  const content = [1, 0x78, ...Array.from({ length: count }, () => [...PLACE]).flat()];
  const length = [(content.length & 0x7f) | 0x80, content.length >> 7];
  return Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0, ...length, ...content);
};

describe("drawWithOwnFont", () => {
  it("ändert nur, woher Schrift und Nummer kommen, ihre Reihenfolge und die Funktion", () => {
    const original = moduleWith(1);
    const changed = [...drawWithOwnFont(original)].flatMap((byte, at) =>
      byte === original[at] ? [] : [[original[at], byte]],
    );
    expect(changed).toEqual([
      // m_wsName (456) → m_wsPath (468), die Felder der std::wstring
      [0xd3, 0xdf],
      [0xd0, 0xdc],
      [0xc8, 0xd4],
      [0xc8, 0xd4],
      [0xcc, 0xd8],
      [0xf0, 0xec], // m_lStyle (496) → m_lFaceIndex (492)
      [0x20, 0x1c], // Größe, Stil → Index, Größe
      [0x1c, 0x20],
      [0x90, 0x94], // LoadFontByName (144) → LoadFontFromFile (148)
    ]);
  });

  it.each([
    ["die Stelle fehlt", 0],
    ["die Stelle steht zweimal da", 2],
  ])("bricht ab, wenn x2t anders übersetzt ist: %s", (_name, count) => {
    expect(() => drawWithOwnFont(moduleWith(count))).toThrow("draw-with-own-font.ts");
  });
});
