// Der Eingriff in x2t.wasm und drawingfile.wasm (engine/scripts/write-pdf-author.ts, #748, #776) an kleinen Modulen mit
// derselben Stelle; an den echten prüfen es e2e/pdf-comment-author.spec.ts und e2e/pdf-new-file-comments.spec.ts.
import { describe, expect, it } from "vitest";
import { writePdfAuthor } from "../engine/scripts/write-pdf-author";

const section = (id: number, ...content: number[]) => [id, content.length, ...content];

/** Wie SetT: Parameter 3 ist der alte Autor; gibt 1 zurück, wenn der neue geschrieben wird. */
const setT = (...key: number[]) => [...[0x02, 0x40, 0x20, 0x03, 0x0d, 0x00, ...key, 0x41, 0x01, 0x0f, 0x0b]];
const SET_T = {
  "x2t.wasm": setT(0x20, 0x05, 0x20, 0x00, 0x41, 0x08, 0x6a, 0x41, 0xba, 0xfb, 0x0e, 0x10, 0x00),
  "drawingfile.wasm": setT(0x20, 0x02, 0x41, 0xd4, 0x00, 0x3b, 0x01, 0x08),
};
const files = ["x2t.wasm", "drawingfile.wasm"] as const;

const moduleWith = (...code: number[]) =>
  Uint8Array.of(
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, 2, 0x60, 3, 0x7f, 0x7f, 0x7f, 0, 0x60, 6, ...Array<number>(6).fill(0x7f), 1, 0x7f),
    ...section(2, 1, 1, 0x65, 1, 0x66, 0, 0),
    ...section(3, 1, 1),
    ...section(5, 1, 0, 1),
    ...section(7, 1, 1, 0x73, 0, 1),
    ...section(10, 1, code.length + 4, 0, ...code, 0x41, 0x00, 0x0b),
  );

const writes = (wasm: Uint8Array<ArrayBuffer>, old: number) => {
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm), { e: { f: () => {} } });
  return (exports.s as (...values: number[]) => number)(0, 0, 0, old, 0, 0) === 1;
};

describe.each(files)("writePdfAuthor in %s", (file) => {
  it("schreibt den Autor auch, wo schon einer steht", () => {
    const original = moduleWith(...SET_T[file]);
    expect([writes(original, 0), writes(original, 7)]).toEqual([true, false]);
    const patched = writePdfAuthor(original, file);
    expect([writes(patched, 0), writes(patched, 7)]).toEqual([true, true]);
  });

  const [other] = files.filter((each) => each !== file);
  it.each([
    ["die Stelle fehlt", moduleWith()],
    ["die Stelle steht zweimal da", moduleWith(...SET_T[file], ...SET_T[file])],
    ["nur die Stelle der anderen Datei steht da", moduleWith(...SET_T[other ?? file])],
  ])("bricht ab, wenn die Datei anders übersetzt ist: %s", (_name, wasm) => {
    expect(() => writePdfAuthor(wasm, file)).toThrow(new RegExp(`^${file} .*write-pdf-author\\.ts`));
  });
});
