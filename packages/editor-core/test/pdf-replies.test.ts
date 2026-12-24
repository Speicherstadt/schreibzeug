import { describe, expect, it } from "vitest";
import { readForeignReplies } from "../src/pdf-replies";

type Info = { type: number; AP: { i: number }; RefTo?: number; StateModel?: number };
type Reply = { CreationDate?: string; LastModified?: string };

const TEXT = 0;
const HIGHLIGHT = 8;
const REVIEW = 1;
const DATE = "D:20260101120000Z";
const TIME = Date.UTC(2026, 0, 1, 12);

/** Die Engine, soweit sie Anmerkungen einliest: Sie nimmt alles, wie es kommt. */
const fakeEngine = () => {
  const read: Info[] = [];
  class CAnnotationText {
    created: unknown;
    changed: unknown;
    SetCreationDate(time: unknown) {
      this.created = time;
    }
    SetModDate(time: unknown) {
      this.changed = time;
    }
    GetModDate(_forFile?: boolean) {
      return this.changed;
    }
  }
  class CPDFDoc {
    private_AddAnnotsByInfo(infos: Info[]) {
      read.push(...infos);
    }
  }
  const parse = (date: string) => (/D:\d{14}/.test(date) ? new Date(TIME) : null);
  const AscPDF = {
    ANNOTATIONS_TYPES: { Text: TEXT },
    TEXT_ANNOT_STATE_MODEL: { Review: REVIEW },
    CAnnotationText,
    CPDFDoc,
    ParsePDFDate: parse,
    ReadAnnotReplyJSON: (note: CAnnotationText, { CreationDate, LastModified }: Reply) => {
      note.SetCreationDate(AscPDF.ParsePDFDate(CreationDate as string)?.getTime());
      note.SetModDate(AscPDF.ParsePDFDate(LastModified as string)?.getTime());
    },
  };
  readForeignReplies({ AscPDF } as never);
  return { AscPDF, parse, read };
};

describe("the order of replies", () => {
  const info = (i: number, more: Partial<Info> = {}): Info => ({ type: TEXT, AP: { i }, ...more });
  const readInOrder = (infos: Info[]) => {
    const { AscPDF, read } = fakeEngine();
    new AscPDF.CPDFDoc().private_AddAnnotsByInfo(infos);
    return read.map(({ AP, RefTo }) => [AP.i, RefTo]);
  };

  it("puts every reply behind the annotations, at the top one of its thread", () => {
    const infos = [
      info(3, { RefTo: 2 }),
      info(2, { RefTo: 1 }),
      info(1, { type: HIGHLIGHT }),
      info(5, { RefTo: 4 }),
      // Zu einer anderen gehörig (`RT` Group), selbst keine Antwort: Die Engine lädt sie für sich.
      info(4, { type: HIGHLIGHT, RefTo: 1 }),
    ];
    expect(readInOrder(infos)).toEqual([
      [1, undefined],
      [4, 1],
      [3, 1],
      [2, 1],
      [5, 1],
    ]);
  });

  it("makes a note of a reply to something the engine does not load, or in a circle", () => {
    expect(readInOrder([info(1, { RefTo: 9 }), info(2, { RefTo: 3 }), info(3, { RefTo: 2 })])).toEqual([
      [1, undefined],
      [2, undefined],
      [3, undefined],
    ]);
  });

  it("leaves a review state to the engine, which skips it", () => {
    expect(readInOrder([info(1, { RefTo: 9, StateModel: REVIEW })])).toEqual([[1, 9]]);
  });
});

describe("a reply with something missing", () => {
  const read = (reply: Reply, { text, textOnPage = false }: { text?: string; textOnPage?: boolean } = {}) => {
    const { AscPDF, parse } = fakeEngine();
    const answered = Object.assign(new AscPDF.CAnnotationText(), {
      contents: text,
      GetContents: () => answered.contents,
      SetContents: (value: string) => {
        answered.contents = value;
      },
      IsUseContentAsComment: () => !textOnPage,
    });
    AscPDF.ReadAnnotReplyJSON(answered, reply);
    expect(AscPDF.ParsePDFDate).toBe(parse);
    return { dates: [answered.created, answered.changed], text: answered.contents };
  };

  it("reads the dates it has and leaves out one that is missing or cannot be read", () => {
    expect(read({ CreationDate: DATE, LastModified: DATE }).dates).toEqual([TIME, TIME]);
    expect(read({ LastModified: DATE }).dates).toEqual([undefined, TIME]);
    expect(read({ CreationDate: DATE, LastModified: "gestern" }).dates).toEqual([TIME, undefined]);
  });

  it("takes a missing text of the answered annotation as empty, but not one that stands on the page", () => {
    expect(read({}).text).toBe("");
    expect(read({}, { text: "Kommentar" }).text).toBe("Kommentar");
    expect(read({}, { textOnPage: true }).text).toBeUndefined();
  });

  it("keeps a missing date missing when the engine makes the reply anew, and gives it as a text", () => {
    const { AscPDF } = fakeEngine();
    const note = new AscPDF.CAnnotationText();
    for (const missing of ["", "0", 0]) {
      note.SetCreationDate(missing);
      note.SetModDate(missing);
      expect([note.created, note.changed]).toEqual([undefined, undefined]);
    }
    expect([note.GetModDate(), note.GetModDate(true)]).toEqual(["", undefined]);
    note.SetModDate(DATE);
    expect(note.GetModDate()).toBe(DATE);
  });
});
