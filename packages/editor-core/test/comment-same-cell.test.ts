import { describe, expect, it, vi } from "vitest";
import { joinCommentsOnSameCell, type SameCellWindow } from "../src/comment-same-cell";

const COMMENT_CLASS = {};
const ADD = 1;
const CHANGE = 3;

type Data = {
  id: string;
  nCol: number;
  nRow: number;
  coords: object | null;
  bDocument: boolean;
  aReplies: Data[];
  asc_getId(): string;
  asc_addReply(reply: Data): void;
  clone(): Data;
};
/** cell/model/CellComment.js `asc_CCommentData`, so weit es hier zählt. */
const comment = (
  id: string,
  nCol: number,
  nRow: number,
  replies: string[] = [],
  coords: object | null = {},
): Data => {
  const data: Data = {
    id,
    nCol,
    nRow,
    coords,
    bDocument: false,
    aReplies: replies.map((text): Data => comment(text, nCol, nRow)),
    asc_getId: () => id,
    asc_addReply: (reply: Data) => void data.aReplies.push(reply),
    clone: (): Data => {
      const copy = comment(id, data.nCol, data.nRow, [], data.coords);
      copy.aReplies = data.aReplies.map((reply) => reply.clone());
      return copy;
    },
  };
  return data;
};

/** Eine Arbeitsmappe mit eigenen, ungesendeten Kommentaren; `receive` spielt fremde ein. */
const open = (own: Data[], isLoading = false) => {
  const sheet = { index: 0, aComments: [...own] };
  const cellCommentator = {
    removeComment: (id: string) => {
      sheet.aComments = sheet.aComments.filter((each) => each.id !== id);
    },
    changeComment: (id: string, data: Data) => {
      sheet.aComments = sheet.aComments.map((each) => (each.id === id ? data : each));
    },
  };
  const waiting: (() => void)[] = [];
  const prototype = {
    aWorksheets: [sheet],
    aCollaborativeActions: [own.map((Data) => ({ Class: COMMENT_CLASS, Type: ADD, Data }))],
    oApi: { wb: { getWorksheet: () => ({ cellCommentator }) } },
    DeserializeHistory: (changes: Data[], done: (() => void) | null) => {
      sheet.aComments.push(...changes);
      if (isLoading) waiting.push(() => done?.());
      else done?.();
    },
  };
  joinCommentsOnSameCell({
    AscCH: { historyitem_Comment_Add: ADD, historyitem_Comment_Change: CHANGE },
    AscCommonExcel: { Workbook: { prototype }, g_oUndoRedoComment: COMMENT_CLASS },
  } as unknown as SameCellWindow);
  const threads = () => sheet.aComments.map(({ id, aReplies }) => [id, ...aReplies.map((reply) => reply.id)]);
  const load = () => {
    for (const run of waiting.splice(0)) run();
  };
  return { sheet, threads, prototype, load, receive: prototype.DeserializeHistory.bind(prototype) };
};

describe("joinCommentsOnSameCell", () => {
  it("makes the own comment, not sent yet, an answer to the one that came first, with its answers", () => {
    const { threads, receive } = open([comment("Ben", 1, 1, ["Nachtrag"])]);
    const sent = vi.fn(() => expect(threads()).toEqual([["Anna", "Ben", "Nachtrag"]]));
    receive([comment("Anna", 1, 1)], sent);
    // Zusammengeführt ist, bevor die Engine sendet.
    expect(sent).toHaveBeenCalledOnce();
  });

  it("gives the first one the place on the sheet that the engine gave to the own one", () => {
    const place = { nTop: 4 };
    const { sheet, receive } = open([comment("Ben", 1, 1, [], place)]);
    receive([comment("Anna", 1, 1, [], null)], null);
    expect(sheet.aComments[0]?.coords).toBe(place);
  });

  // Sortieren setzt vorhandene Kommentare um, statt sie neu anzulegen (cell/model/CellComment.js sortComments).
  it.each([
    ["moved there", 2, [["Anna", "Ben"]]],
    ["only answered", 1, [["Ben"], ["Anna"]]],
  ] as const)("when an own comment, sent before, was %s", (_what, rowBefore, expected) => {
    const { threads, prototype, receive } = open([comment("Ben", 1, 1)]);
    const Data = { from: comment("Ben", 1, rowBefore), to: comment("Ben", 1, 1) };
    prototype.aCollaborativeActions = [[{ Class: COMMENT_CLASS, Type: CHANGE, Data }]] as never;
    receive([comment("Anna", 1, 1)], null);
    expect(threads()).toEqual(expected);
  });

  it("leaves comments on other cells alone", () => {
    const { threads, receive } = open([comment("Ben", 1, 2)]);
    receive([comment("Anna", 1, 1)], null);
    expect(threads()).toEqual([["Ben"], ["Anna"]]);
  });

  // Das tut die Person, deren Kommentar noch nicht gesendet war, sonst käme die Antwort doppelt an.
  it("leaves the joining to the other person when the own comment is sent already", () => {
    const { sheet, threads, receive } = open([]);
    sheet.aComments.push(comment("Anna", 1, 1));
    receive([comment("Ben", 1, 1)], null);
    expect(threads()).toEqual([["Anna"], ["Ben"]]);
  });

  it("joins as well when the engine sends while it still loads a font for the others' changes", () => {
    const { sheet, threads, prototype, load } = open([comment("Ben", 1, 1)], true);
    prototype.DeserializeHistory([comment("Anna", 1, 1)], null);
    // Gesendet ist schon (cell/model/Workbook.js SerializeHistory).
    prototype.aCollaborativeActions = [];
    expect(sheet.aComments).toHaveLength(2);
    load();
    expect(threads()).toEqual([["Anna", "Ben"]]);
  });
});
