import { expect, it } from "vitest";
import { removeCommentsInFile } from "../src/pdf-removed-comments";

const TYPES = { Text: 0, FreeText: 2, Line: 3, Square: 4 };

/** Öffnet eine Anmerkung und gibt, was die Engine als Text liest und nach dem Löschen in die Datei schreibt. */
const open = (type: number, Contents: string | undefined, more: object = {}) => {
  const written: unknown[] = [];
  const shape = {
    _contents: undefined as string | undefined,
    GetApIdx: () => 7,
    WriteToBinaryBase() {
      written.push(this._contents);
    },
  };
  const prototype = {
    private_AddAnnotsByInfo: (infos: Array<{ Contents?: string }>) => {
      shape._contents = infos[0]?.Contents;
      return [shape];
    },
  };
  removeCommentsInFile({ AscPDF: { ANNOTATIONS_TYPES: TYPES, CPDFDoc: { prototype } } } as never);
  prototype.private_AddAnnotsByInfo([{ type, AP: { i: 7 }, Contents, ...more } as never]);
  const read = shape._contents;
  shape.WriteToBinaryBase();
  shape._contents = undefined;
  shape.WriteToBinaryBase();
  expect(shape._contents).toBeUndefined();
  return { read, kept: written[0], removed: written[1] };
};

it("writes an empty text for a deleted comment, so that the old one goes from the file", () => {
  expect(open(TYPES.Square, "Kommentar")).toEqual({ read: "Kommentar", kept: "Kommentar", removed: "" });
});

it("takes a shape with an empty text for one without a comment", () => {
  expect(open(TYPES.Square, "").read).toBeUndefined();
});

it("leaves a shape alone that never had a text, and texts that are no comment", () => {
  expect(open(TYPES.Square, undefined).removed).toBeUndefined();
  for (const [type, more] of [
    [TYPES.Text, {}],
    [TYPES.FreeText, {}],
    [TYPES.Line, { Cap: true }],
  ] as const)
    expect(open(type, "", more)).toEqual({ read: "", kept: "", removed: undefined });
});
