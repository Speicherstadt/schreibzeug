import { describe, expect, it } from "vitest";
import { readIncompleteReplies } from "../src/pdf-replies";

type Reply = { CreationDate?: string; LastModified?: string };

const DATE = "D:20260101120000Z";
const TIME = Date.UTC(2026, 0, 1, 12);

/** Liest eine Antwort, wie die Engine es tut, und gibt zurück, was dabei ankommt. */
const read = (reply: Reply, { text, textOnPage = false }: { text?: string; textOnPage?: boolean } = {}) => {
  const answered = {
    contents: text,
    GetContents: () => answered.contents,
    SetContents: (value: string) => {
      answered.contents = value;
    },
    IsUseContentAsComment: () => !textOnPage,
  };
  const dates: unknown[] = [];
  const parse = (date: string) => (date.match(/D:\d{14}/) ? new Date(TIME) : null);
  const AscPDF = {
    ParsePDFDate: parse,
    ReadAnnotReplyJSON: (_: unknown, { CreationDate, LastModified }: Reply) => {
      for (const date of [CreationDate, LastModified])
        dates.push(AscPDF.ParsePDFDate(date as string)?.getTime());
    },
  };
  readIncompleteReplies({ AscPDF } as never);
  AscPDF.ReadAnnotReplyJSON(answered, reply);
  expect(AscPDF.ParsePDFDate).toBe(parse);
  return { dates, text: answered.contents };
};

describe("readIncompleteReplies", () => {
  it("reads the dates a reply has and leaves out one that is missing or cannot be read", () => {
    expect(read({ CreationDate: DATE, LastModified: DATE }).dates).toEqual([TIME, TIME]);
    expect(read({ LastModified: DATE }).dates).toEqual([undefined, TIME]);
    expect(read({ CreationDate: DATE, LastModified: "gestern" }).dates).toEqual([TIME, undefined]);
  });

  it("gives a reply to a text box without a date the time 0, which the engine needs there", () => {
    expect(read({}, { textOnPage: true }).dates).toEqual([0, 0]);
  });

  it("takes a missing text of the answered annotation as empty, but not one that stands on the page", () => {
    expect(read({}).text).toBe("");
    expect(read({}, { text: "Kommentar" }).text).toBe("Kommentar");
    expect(read({}, { textOnPage: true }).text).toBeUndefined();
  });
});
