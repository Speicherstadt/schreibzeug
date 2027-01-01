import { describe, expect, it } from "vitest";
import { readEmptyCommentsAsNone, removeCommentsInFile } from "../src/pdf-removed-comments";

const AscPDF = { ANNOTATIONS_TYPES: { Text: 0, FreeText: 2, Line: 3, Square: 4 } };
const { Text, FreeText, Line, Square } = AscPDF.ANNOTATIONS_TYPES;

type Info = { type: number; Contents?: string | undefined; Cap?: boolean };

/** Speichert ein PDF, in dessen Datei diese Anmerkungen stehen; im Editor haben sie diese Texte. */
const save = (inFile: Info[], texts: Array<string | undefined>, how: "Save" | "SaveForSplit" = "Save") => {
  const annots = texts.map((_contents, index) => ({ _contents, GetApIdx: () => index }));
  const write = () => annots.map(({ _contents }) => _contents);
  const renderer = {
    file: { nativeFile: { getAnnotationsInfo: () => inFile.map((info, i) => ({ AP: { i }, ...info })) } },
    Save: write,
    SaveForSplit: write,
  };
  const api = { getPDFDoc: () => ({ annots }), getDocumentRenderer: () => renderer };
  removeCommentsInFile({ AscPDF } as never, api as never);
  const written = renderer[how]();
  expect(write()).toEqual(texts);
  return written;
};

describe("removeCommentsInFile", () => {
  it("writes an empty text for a deleted comment, so that the old one goes from the shape", () => {
    const inFile = [{ type: Square, Contents: "Eins" }, { type: Square, Contents: "Zwei" }, { type: Square }];
    for (const how of ["Save", "SaveForSplit"] as const)
      expect(save(inFile, ["Eins", undefined, undefined], how)).toEqual(["Eins", "", undefined]);
  });

  it("leaves texts alone that are no comment, and annotations the file does not have yet", () => {
    const inFile = [
      { type: Text, Contents: "Notiz" },
      { type: FreeText, Contents: "Textfeld" },
      { type: Line, Contents: "Beschriftung", Cap: true },
    ];
    const none = [undefined, undefined, undefined, undefined];
    expect(save(inFile, none)).toEqual(none);
  });
});

describe("readEmptyCommentsAsNone", () => {
  const read = (info: Info) => {
    const infos: Info[] = [];
    const prototype = {
      private_AddAnnotsByInfo: (from: Info[]) => {
        infos.push(...from);
      },
    };
    readEmptyCommentsAsNone({ AscPDF: { ...AscPDF, CPDFDoc: { prototype } } } as never);
    prototype.private_AddAnnotsByInfo([info]);
    return infos[0]?.Contents;
  };

  it("takes a shape with an empty text for one without a comment", () => {
    expect(read({ type: Square, Contents: "" })).toBeUndefined();
    expect(read({ type: Square, Contents: "Kommentar" })).toBe("Kommentar");
  });

  it("leaves notes, text boxes and captions as they are", () => {
    expect(read({ type: Text, Contents: "" })).toBe("");
    expect(read({ type: FreeText, Contents: "" })).toBe("");
    expect(read({ type: Line, Contents: "", Cap: true })).toBe("");
  });
});
