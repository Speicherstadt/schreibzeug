import { describe, expect, it } from "vitest";
import { readForeignReplies } from "../src/pdf-replies";

type Info = { type: number; AP: { i: number }; RefTo?: number; StateModel?: number; meta?: string };
type Reply = { CreationDate?: string; LastModified?: string; Contents?: string; StateModel?: number };

const TEXT = 0;
const HIGHLIGHT = 8;
const MARKED = 0;
const REVIEW = 1;
const DATE = "D:20260101120000Z";
const TIME = "D:20260101120000Z00'00'";

/** Die Engine, soweit sie Anmerkungen einliest: Sie nimmt alles, wie es kommt. */
const fakeEngine = () => {
  const read: Info[] = [];
  const firstPages: unknown[] = [];
  class CAnnotationText {
    reply: unknown;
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
    private_AddAnnotsByInfo(infos: Info[], firstPage?: number) {
      for (const info of infos) read.push(info);
      firstPages.push(firstPage);
      return read;
    }
  }
  // Nur ganze Angaben liest die Engine richtig; hier steht das Datum statt der Millisekunden.
  const parse = (date: string) => (/^D:\d{14}[Z+-]\d\d'\d\d'$/.test(date) ? { getTime: () => date } : null);
  const AscPDF = {
    ANNOTATIONS_TYPES: { Text: TEXT },
    TEXT_ANNOT_STATE_MODEL: { Marked: MARKED, Review: REVIEW },
    CAnnotationText,
    CPDFDoc,
    ParsePDFDate: parse,
    ReadAnnotReplyJSON: (note: CAnnotationText, { CreationDate, LastModified, Contents }: Reply) => {
      note.reply = Contents;
      note.SetCreationDate(AscPDF.ParsePDFDate(CreationDate as string)?.getTime());
      note.SetModDate(AscPDF.ParsePDFDate(LastModified as string)?.getTime());
    },
  };
  readForeignReplies({ AscPDF } as never);
  return { AscPDF, read, firstPages };
};

describe("the order of replies", () => {
  const info = (i: number, more: Partial<Info> = {}): Info => ({ type: TEXT, AP: { i }, ...more });
  const readInOrder = (infos: Info[]) => {
    const { AscPDF, read } = fakeEngine();
    new AscPDF.CPDFDoc().private_AddAnnotsByInfo(infos);
    return read.map(({ AP, RefTo }) => [AP.i, RefTo]);
  };

  it("leaves the replies at a note that has a review state of its own", () => {
    expect(readInOrder([info(1, { StateModel: REVIEW }), info(2, { RefTo: 1 })])).toEqual([
      [1, undefined],
      [2, 1],
    ]);
  });

  it("reads an appended PDF onto its own pages and gives back its annotations", () => {
    const { AscPDF, read, firstPages } = fakeEngine();
    expect(new AscPDF.CPDFDoc().private_AddAnnotsByInfo([info(1)], 3)).toBe(read);
    expect(firstPages).toEqual([3]);
  });

  it("stays quick when a page lists the same annotations many times", () => {
    const state = { RefTo: 1, StateModel: REVIEW };
    const listed = Array.from({ length: 8_000 }, (_, index) => info(index % 2 ? 1 : 2, state));
    const start = performance.now();
    expect(readInOrder(listed)).toHaveLength(8_000);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("puts every reply behind the annotations, at the top one of its thread and after what it answers", () => {
    const infos = [
      info(3, { RefTo: 2 }),
      info(2, { RefTo: 1 }),
      info(1, { type: HIGHLIGHT }),
      info(5, { RefTo: 4 }),
      // Zu einer anderen gehörig (`RT` Group), selbst keine Antwort: Die Engine lädt sie für sich.
      info(4, { type: HIGHLIGHT, RefTo: 1 }),
      info(6, { RefTo: 1 }),
    ];
    expect(readInOrder(infos)).toEqual([
      [1, undefined],
      [4, 1],
      [2, 1],
      [3, 1],
      [5, 1],
      [6, 1],
    ]);
  });

  it("makes the top reply the note when the engine does not load what it answers", () => {
    expect(readInOrder([info(3, { RefTo: 2 }), info(2, { RefTo: 1 }), info(1, { RefTo: 9 })])).toEqual([
      [1, undefined],
      [2, 1],
      [3, 1],
    ]);
    // Eine Markierung, deren Gruppe fehlt, nimmt ihre Antworten selbst.
    expect(readInOrder([info(1, { type: HIGHLIGHT, RefTo: 9 }), info(2, { RefTo: 1 })])).toEqual([
      [1, undefined],
      [2, 1],
    ]);
  });

  it("keeps a circle together, with the first in the file as the note", () => {
    expect(readInOrder([info(2, { RefTo: 3 }), info(3, { RefTo: 2 })])).toEqual([
      [2, undefined],
      [3, 2],
    ]);
  });

  it("leaves a review state to the engine, which skips it", () => {
    const review = info(1, { RefTo: 9, StateModel: REVIEW });
    expect(readInOrder([review])).toEqual([[1, 9]]);
    expect(readInOrder([review, info(2, { RefTo: 1 }), info(3, { RefTo: 2 })])).toEqual([
      [1, 9],
      [2, undefined],
      [3, 2],
    ]);
  });
});

describe("the engine's own data on an annotation", () => {
  it("is left out when it is broken, so that reading goes on, and kept otherwise", () => {
    const { AscPDF, read } = fakeEngine();
    const meta = '{"isOO":true}';
    const infos = ["{broken", meta, undefined].map((value, i) => ({
      type: TEXT,
      AP: { i },
      ...(value && { meta: value }),
    }));
    new AscPDF.CPDFDoc().private_AddAnnotsByInfo(infos);
    expect(read.map((info) => info.meta)).toEqual([undefined, meta, undefined]);
  });
});

describe("a reply with something missing", () => {
  const read = (reply: Reply, { text, textOnPage = false }: { text?: string; textOnPage?: boolean } = {}) => {
    const { AscPDF } = fakeEngine();
    const answered = Object.assign(new AscPDF.CAnnotationText(), {
      contents: text,
      GetContents: () => answered.contents,
      SetContents: (value: string) => {
        answered.contents = value;
      },
      IsUseContentAsComment: () => !textOnPage,
    });
    AscPDF.ReadAnnotReplyJSON(answered, reply);
    // Andere Aufrufer bekommen für ein fehlendes Datum weiter null.
    expect(AscPDF.ParsePDFDate("gestern")).toBeNull();
    return { dates: [answered.created, answered.changed], text: answered.contents, reply: answered.reply };
  };

  it("reads the dates it has and leaves out one that is missing or cannot be read", () => {
    expect(read({ CreationDate: DATE, LastModified: DATE }).dates).toEqual([TIME, TIME]);
    expect(read({ LastModified: DATE }).dates).toEqual([undefined, TIME]);
    expect(read({ CreationDate: DATE, LastModified: "gestern" }).dates).toEqual([TIME, undefined]);
  });

  it("completes a date that leaves out what it may", () => {
    const { dates } = read({ CreationDate: "D:2026", LastModified: "D:20260203040506+01'" });
    expect(dates).toEqual(["D:20260101000000Z00'00'", "D:20260203040506+01'00'"]);
    expect(read({ CreationDate: "D:20260203040506-08'30" }).dates[0]).toBe("D:20260203040506-08'30'");
  });

  it("gives a reply without a text an empty one", () => {
    expect(read({}).reply).toBe("");
    expect(read({ Contents: "Antwort" }).reply).toBe("Antwort");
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

it("completes the date of a note too, not only of a reply", () => {
  const { AscPDF } = fakeEngine();
  expect(AscPDF.ParsePDFDate("D:20260203040506+01'")?.getTime()).toBe("D:20260203040506+01'00'");
});
