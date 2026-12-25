import { describe, expect, it, vi } from "vitest";
import {
  cellCommentApi,
  commentOfCell,
  createCommentCommands,
  readComment,
  writeComment,
} from "../src/comments";
import type { CommentApi } from "../src/engine-types";
import type { Comment } from "../src/state";
import { fakeCommentData } from "./fake-engine";

/** Berlin in summer: two hours ahead of UTC, so getTimezoneOffset is -120 minutes. */
const BERLIN_SUMMER = -120 * 60_000;
const NOON_UTC = Date.UTC(2026, 9, 23, 12, 0);

const comment: Omit<Comment, "id"> = {
  authorId: "u1",
  author: "Tristan",
  text: "Bitte prüfen",
  time: NOON_UTC,
  quote: "Hallo Schreibzeug",
  resolved: false,
  guid: "6A1B2C3D",
  replies: [{ authorId: "u2", author: "Anna", text: "Erledigt", time: NOON_UTC + 60_000 }],
};

describe("comments as data", () => {
  it("writes both of the engine's times: local-as-UTC and real milliseconds", () => {
    const data = writeComment(fakeCommentData, comment, BERLIN_SUMMER);
    expect(data.asc_getOnlyOfficeTime()).toBe(String(NOON_UTC));
    expect(data.asc_getTime()).toBe(String(NOON_UTC + 2 * 3_600_000));
  });

  it("reads back what it wrote, replies included", () => {
    const data = writeComment(fakeCommentData, comment, BERLIN_SUMMER);
    expect(readComment("c1", data, BERLIN_SUMMER)).toEqual({ id: "c1", ...comment });
  });

  it("reads the local time when a file has no OOTime", () => {
    const data = fakeCommentData();
    data.asc_putTime(String(NOON_UTC + 2 * 3_600_000));
    expect(readComment("c1", data, BERLIN_SUMMER).time).toBe(NOON_UTC);
  });

  it.each(["", null])("tells a place without text from the whole document (%j)", (quote) => {
    const data = writeComment(fakeCommentData, { ...comment, quote });
    expect(data.asc_getQuoteText()).toBe(quote);
    expect(readComment("c1", data).quote).toBe(quote);
  });

  it("gives the engine back what it knows a comment and its replies by, and nothing for a new reply", () => {
    const data = fakeCommentData();
    data.asc_putUserData("1_7");
    const answer = fakeCommentData();
    answer.asc_putUserData("1_9");
    data.asc_addReply(answer);
    data.asc_addReply(fakeCommentData());
    const { id: _, ...comment } = readComment("1_7", data);
    const written = writeComment(fakeCommentData, comment);
    expect(written.asc_getUserData()).toBe("1_7");
    expect([0, 1].map((index) => written.asc_getReply(index).asc_getUserData())).toEqual(["1_9", ""]);
  });
});

describe("adding a comment", () => {
  /** Eine Engine, die auf einen neuen Kommentar mit `answer` antwortet und ihn anlegt oder nicht. */
  const engine = <T>(answer: T, isAdded = false) => {
    const state: { comments: Comment[] } = { comments: [] };
    const api = {
      asc_addComment: (): T => {
        if (isAdded) state.comments = [{ ...comment, id: "c1" }];
        return answer;
      },
      asc_changeComment: () => {},
      asc_removeComment: () => {},
      asc_selectComment: () => {},
    };
    return { api, state };
  };
  const add = ({ api, state }: { api: CommentApi; state: { comments: Comment[] } }) =>
    createCommentCommands(api, () => state.comments, { id: "u1", name: "Tristan" }, fakeCommentData).add(
      "Bitte prüfen",
    );
  /** Die Tabelle, deren aktive Zelle den Kommentar `existing` hat; so fragt die Engine selbst danach. */
  const cellWith = (answer: undefined | false, existing: string | null = null) => {
    const { api, state } = engine(answer);
    const getComment = (col: number, row: number, excludeHidden: boolean, withoutViewCheck: boolean) =>
      existing && col === 1 && row === 3 && !excludeHidden && withoutViewCheck
        ? { asc_getId: () => existing }
        : null;
    const sheet = {
      model: { selectionRange: { activeCell: { col: 1, row: 3 } } },
      cellCommentator: { getComment },
    };
    return { api: { ...api, wb: { getWorksheet: () => sheet } }, state };
  };
  const addToCell = (...cell: Parameters<typeof cellWith>) => {
    const { api, state } = cellWith(...cell);
    return add({ api: cellCommentApi(api), state });
  };

  it("returns the id the engine tells", () => {
    expect(add(engine("c1", true))).toBe("c1");
  });

  it("returns no id for a text the engine took without telling one, such as a reply to a PDF's note", () => {
    expect(add(engine(undefined, true))).toBe("");
  });

  // Präsentation und PDF sagen bei einer Ablehnung nur nichts.
  it("returns null when no comment came of it", () => {
    expect(add(engine(undefined))).toBeNull();
  });

  // Sonst läge der nächste Versuch nicht mehr auf dem markierten Text (word.ts, slide.ts).
  it("leaves the selection to the engine until a comment is taken", () => {
    const onAdded = vi.fn();
    const send = ({ api, state }: ReturnType<typeof engine<string | null | undefined>>) =>
      createCommentCommands(
        api,
        () => state.comments,
        { id: "u1", name: "Tristan" },
        fakeCommentData,
        Date.now,
        onAdded,
      ).add("Bitte prüfen");
    send(engine<string | null | undefined>(null));
    send(engine<string | null | undefined>(undefined));
    expect(onAdded).not.toHaveBeenCalled();
    send(engine<string | null | undefined>("c1", true));
    expect(onAdded).toHaveBeenCalledOnce();
  });

  // Zu mehreren legt die Tabelle ihn erst an, wenn der Server die Sperre bestätigt hat.
  it("waits for no comment in the spreadsheet, which refuses with false", () => {
    expect(addToCell(undefined)).toBe("");
    expect(addToCell(false)).toBeNull();
  });

  // Je Zelle gibt es nur einen; die Engine verwirft den zweiten und sagt nichts (#482).
  it("refuses a second comment on a cell and tells which one is there", () => {
    expect(addToCell(undefined, "c1")).toBeNull();
    expect(commentOfCell(cellWith(undefined, "c1").api)).toBe("c1");
    expect(commentOfCell(cellWith(undefined).api)).toBeNull();
  });
});
