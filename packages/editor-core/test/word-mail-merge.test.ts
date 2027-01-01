import { describe, expect, it } from "vitest";
import type { Convert } from "../src/converter";
import { ENGLISH_TEXTS } from "../src/engine-texts";
import type { WordEngineApi, WordWindow } from "../src/engine-types";
import { createMailMergeCommands } from "../src/word-mail-merge";

const MERGEFIELD = 1;

/** The parts of the engine a mail merge touches, recording what is asked of them. */
const fakes = (
  recipients = 2,
  image = new Response(new Uint8Array([7])),
  aborts?: string,
  merged: object | null = { merged: true },
) => {
  const calls: unknown[][] = [];
  const fields = ["Name", "Ort", "Name", undefined].map((name) => ({ Get_Argument: () => name }));
  const api = {
    asc_StartMailMergeByList: (rows: string[][]) => calls.push(["start", rows]),
    asc_SetHighlightMailMergeFields: (on: boolean) => calls.push(["highlight", on]),
    asc_AddMailMergeField: (name: string) => calls.push(["field", name]),
    asc_PreviewMailMergeResult: (index: number) => calls.push(["preview", index]),
    asc_EndPreviewMailMergeResult: () => calls.push(["endPreview"]),
    asc_GetReceptionsCount: () => recipients,
    WordControl: {
      m_oLogicDocument: {
        Get_MailMergedDocument: () => merged,
        FieldsManager: {
          GetAllFieldsByType: (type: number) => (type === MERGEFIELD ? fields : []),
        },
      },
    },
  } as unknown as WordEngineApi;
  const win = {
    AscWord: { fieldtype_MERGEFIELD: MERGEFIELD },
    AscCommonWord: {
      BinaryFileWriter: function BinaryFileWriter(this: { Write: () => string }, document: unknown) {
        this.Write = () => (document === merged ? "DOCY;v5;3;abc" : "wrong");
      },
    },
    AscCommon: { g_oDocumentUrls: { getUrls: () => ({ "media/image1.png": "blob:image1" }) } },
    fetch: async () => image,
  } as unknown as WordWindow;
  const conversions: unknown[][] = [];
  const convert: Convert = async (bytes, from, to, media) => {
    conversions.push([new TextDecoder().decode(bytes), from, to, media]);
    if (aborts) throw new Error(aborts);
    return { bytes: new Uint8Array([80, 75]), media: {} };
  };
  return { calls, conversions, commands: createMailMergeCommands(win, api, convert, ENGLISH_TEXTS) };
};

describe("mail merge", () => {
  it("hands the recipients to the engine and shades the fields", () => {
    const { calls, commands } = fakes();
    commands.setRecipients([
      ["Name", "Ort"],
      ["Anna", "Bühl"],
    ]);
    expect(calls).toEqual([
      [
        "start",
        [
          ["Name", "Ort"],
          ["Anna", "Bühl"],
        ],
      ],
      ["highlight", true],
    ]);
  });

  it("inserts fields, previews a recipient and ends the preview", () => {
    const { calls, commands } = fakes();
    commands.insertField("Ort");
    commands.preview(1);
    commands.endPreview();
    expect(calls).toEqual([["field", "Ort"], ["preview", 1], ["endPreview"]]);
  });

  it("names the merge fields of the document once each", () => {
    expect(fakes().commands.fieldsInDocument()).toEqual(["Name", "Ort"]);
  });

  it("writes the merged letters in the binary format and has x2t make a .docx of them", async () => {
    const { conversions, commands } = fakes();
    expect(await commands.mergedDocx()).toEqual(new Uint8Array([80, 75]));
    expect(conversions).toEqual([["DOCY;v5;3;abc", "bin", "docx", { "image1.png": new Uint8Array([7]) }]]);
  });

  it("says why an image did not load when the letters cannot do without it", async () => {
    const { commands } = fakes(2, new Response("{}", { status: 503 }), "x2t aborted");
    await expect(commands.mergedDocx()).rejects.toThrow("503");
  });

  it("merges although an image the letters do not hold did not load", async () => {
    const { conversions, commands } = fakes(2, new Response("{}", { status: 503 }));
    await commands.mergedDocx();
    expect(conversions).toEqual([["DOCY;v5;3;abc", "bin", "docx", { "image1.png": new Uint8Array(0) }]]);
  });

  it("refuses to merge without recipients, with a text marked as for the person", async () => {
    await expect(fakes(0).commands.mergedDocx()).rejects.toMatchObject({
      own: true,
      message: ENGLISH_TEXTS.mailMergeNoRecipients,
    });
  });

  it("says in a text for the person that the engine put no letters together", async () => {
    await expect(fakes(2, undefined, undefined, null).commands.mergedDocx()).rejects.toMatchObject({
      own: true,
      message: ENGLISH_TEXTS.mailMergeFailed,
    });
  });
});
