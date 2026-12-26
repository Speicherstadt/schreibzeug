import { describe, expect, it } from "vitest";
import { watchTarget } from "../src/locked-text";
import { lockJoinedParagraphs } from "../src/paragraph-locks";

const REMOVE = 40;
const DELETE = 41;
const TEXT = 1;

/** Zwei Absätze, der Cursor im ersten; das Relay antwortet mit `reply`. */
const twoParagraphs = () => {
  const state = {
    atBegin: false,
    atEnd: false,
    selected: [] as object[],
    selectedText: "Hallo\r\nZweiter",
    fromStart: false,
    toEnd: false,
    taken: false,
    changes: true,
    reply: { lock: {} } as object,
  };
  const checks: unknown[] = [];
  const answers: unknown[] = [];
  const history = { Points: [{}] as unknown[], Index: 0 };
  const second = { IsParagraph: () => true };
  const first = {
    IsCursorAtBegin: () => state.atBegin,
    IsCursorAtEnd: () => state.atEnd,
    IsSelectionFromStart: () => state.fromStart,
    IsSelectionToEnd: () => state.toEnd,
    Get_DocumentPrev: () => null,
    Get_DocumentNext: () => second as object,
  };
  const relay = {
    _CoAuthoringApi: { _locks: {} as Record<string, { state: number }> },
    askLock: (_ids?: unknown, answer?: (result: unknown) => void) => answer?.(state.reply),
  };
  const kept: unknown[] = [];
  const types = new Map<unknown, number>();
  const items = new Map(
    ["1", "2"].map((id) => [
      id,
      {
        id,
        Lock: {
          Is_Locked: () => state.taken && id === "1",
          Set_Type: (type: number) => types.set(id, type),
        },
      },
    ]),
  );
  const text = {
    IsSelectionUse: () => state.selected.length > 0,
    GetSelectedText: () => state.selectedText,
    RemoveSelection: () => {
      state.selected = [];
    },
    GetCurrentParagraph: () => (state.selected.length > 0 ? state.selected : [first]) as [],
    // Wie die Engine: fragen, wenn der schnelle Modus nicht davon befreit, dann ändern.
    Document_Is_SelectionLocked: (_type: number, _data?: unknown, isFree?: boolean) => {
      checks.push(isFree);
      if (!isFree)
        relay.askLock(["2", "1"], (result) => {
          answers.push(result);
        });
      return false;
    },
  };
  const api = { CoAuthoringApi: relay, WordControl: { m_oLogicDocument: text } };
  const common = {
    changestype_Remove: REMOVE,
    changestype_Delete: DELETE,
    c_oAscLockTypes: { kLockTypeMine: 2 },
    CollaborativeEditing: { Add_Unlock2: ({ id }: { id: string }) => kept.push(id) },
    g_oTableId: { Get_ById: (id: string) => items.get(id) ?? null },
    History: history,
  };
  const { askLock } = relay;
  // Die Antwort kommt erst nach der Änderung.
  relay.askLock = (ids, answer) => {
    if (state.changes) {
      history.Points.push({});
      history.Index += 1;
    }
    askLock(ids, answer);
  };
  // Zwischen Frage und Antwort: `stepAfter` merkt sich den Schritt davor.
  lockJoinedParagraphs({ AscCommon: common } as never, api as never);
  return { api, relay, text, state, checks, answers, kept, types, first, second };
};

describe("lockJoinedParagraphs", () => {
  const asks = (type: number, change: Partial<ReturnType<typeof twoParagraphs>["state"]>) => {
    const { text, state, checks } = twoParagraphs();
    Object.assign(state, change);
    text.Document_Is_SelectionLocked(type, null, true);
    return checks.at(-1) === false;
  };

  it("asks for a lock where Backspace or Delete joins or removes paragraphs", () => {
    expect(asks(DELETE, { atEnd: true })).toBe(true);
    expect(asks(REMOVE, { atBegin: true })).toBe(true);
    const paragraph = { IsSelectionFromStart: () => false, IsSelectionToEnd: () => false };
    expect(asks(DELETE, { selected: [paragraph, paragraph] })).toBe(true);
    expect(asks(DELETE, { selected: [{ ...paragraph, IsSelectionFromStart: () => true }] })).toBe(true);
    expect(asks(REMOVE, { selected: [{ ...paragraph, IsSelectionToEnd: () => true }] })).toBe(true);
  });

  it("does not ask for what stays inside a paragraph, or for typing", () => {
    expect(asks(DELETE, {})).toBe(false);
    expect(asks(DELETE, { atBegin: true })).toBe(false);
    expect(asks(REMOVE, { atEnd: true })).toBe(false);
    expect(asks(TEXT, { atEnd: true })).toBe(false);
    const paragraph = { IsSelectionFromStart: () => false, IsSelectionToEnd: () => false };
    expect(asks(DELETE, { selected: [paragraph] })).toBe(false);
  });

  it("refuses a lock for a paragraph whose change by the other person is not applied yet", () => {
    const { text, state, answers } = twoParagraphs();
    state.atEnd = true;
    text.Document_Is_SelectionLocked(DELETE, null, true);
    state.taken = true;
    text.Document_Is_SelectionLocked(DELETE, null, true);
    expect(answers).toEqual([{ lock: {} }, { error: "joined-lock" }]);
  });

  it("gives back what the relay granted next to a paragraph it refused", async () => {
    const { text, relay, state, kept, types } = twoParagraphs();
    Object.assign(state, { atEnd: true, reply: { error: "Already locked by ben" } });
    text.Document_Is_SelectionLocked(DELETE, null, true);
    // Wie die Engine: Den zweiten Absatz der Antwort liest sie nach der Absage für den ersten.
    relay._CoAuthoringApi._locks = { "2": { state: 3 }, "1": { state: 2 } };
    await Promise.resolve();
    expect(kept).toEqual(["1"]);
    expect([...types]).toEqual([["1", 2]]);
  });

  it("still counts a granted paragraph as the other person's until their change is applied", async () => {
    const { text, relay, state, answers, kept, types } = twoParagraphs();
    Object.assign(state, { atEnd: true, taken: true });
    text.Document_Is_SelectionLocked(DELETE, null, true);
    relay._CoAuthoringApi._locks = { "2": { state: 2 }, "1": { state: 2 } };
    await Promise.resolve();
    expect(answers).toEqual([{ error: "joined-lock" }]);
    expect(kept).toEqual(["2", "1"]);
    expect([...types]).toEqual([["2", 2]]);
  });

  it("takes back nothing older when the key changed nothing", () => {
    const { text, state, answers } = twoParagraphs();
    Object.assign(state, { atEnd: true, changes: false, reply: { error: "Already locked by ben" } });
    text.Document_Is_SelectionLocked(DELETE, null, true);
    expect(answers).toEqual([{}]);
  });
});

describe("watchTarget", () => {
  const press = (key: string) => new KeyboardEvent("keydown", { key });

  it("knows whether Delete would still join the same paragraphs", () => {
    const { api, state, first } = twoParagraphs();
    state.atEnd = true;
    const isSame = watchTarget(api, press("Delete"));
    expect(isSame()).toBe(true);
    first.Get_DocumentNext = () => ({ IsParagraph: () => true });
    expect(isSame()).toBe(false);
    state.atEnd = false;
    expect(isSame()).toBe(false);
  });

  it("drops a selection that covers something else by now", () => {
    const { api, state } = twoParagraphs();
    state.selected = [{}];
    const isSame = watchTarget(api, press("Delete"));
    state.selectedText = "HalloZweiter";
    expect(isSame()).toBe(true);
    state.selectedText = "HalloZweiter Absatz";
    expect(isSame()).toBe(false);
    expect(state.selected).toEqual([]);
  });

  it("wants a selection to be still there, and lets Enter come again anywhere", () => {
    const { api, state } = twoParagraphs();
    const enter = watchTarget(api, press("Enter"));
    state.selected = [{}];
    const isSame = watchTarget(api, press("Backspace"));
    expect(isSame()).toBe(true);
    state.selected = [];
    expect(isSame()).toBe(false);
    expect(enter()).toBe(true);
  });
});
