import { describe, expect, it } from "vitest";
import { readForeignStates } from "../src/pdf-states";

const STATES = { Accepted: 2, Rejected: 3, Cancelled: 4, Completed: 5, None: 6, Unknown: 7 };
const TEXT = 0;
const HIGHLIGHT = 8;
const REVIEW = 1;

type Info = {
  type: number;
  AP: { i: number };
  RefTo?: number;
  StateModel?: number;
  State?: number;
  LastModified?: string;
  meta?: string;
};

const note = (i: number, more: Partial<Info> = {}): Info => ({ type: TEXT, AP: { i }, ...more });
/** Ein Status an der Anmerkung `RefTo`; das Datum ist hier nur eine Zahl. */
const status = (i: number, RefTo: number, State: number, time?: number): Info => ({
  ...note(i, { RefTo, State, StateModel: REVIEW }),
  ...(time !== undefined && { LastModified: String(time) }),
});

/** Liest diese Anmerkungen ein und gibt die Notizen, wie die Engine sie anlegt. */
const read = (...infos: Info[]) => {
  const prototype = {
    state: undefined as number | undefined,
    meta: {} as object,
    index: 0,
    GetState() {
      return this.state;
    },
    SetState(state: number) {
      this.state = state;
    },
    GetApIdx() {
      return this.index;
    },
    GetMeta() {
      return this.meta;
    },
    SetMeta(meta: object) {
      this.meta = meta;
    },
  };
  const pdf = {
    private_AddAnnotsByInfo: (from: Info[]) =>
      from
        .filter(({ StateModel }) => StateModel !== REVIEW)
        .map((info) => {
          const added = Object.create(prototype) as typeof prototype;
          added.index = info.AP.i;
          added.meta = JSON.parse(info.meta ?? "{}");
          if (info.State !== undefined) added.SetState(info.State);
          return added;
        }),
  };
  const AscPDF = {
    ANNOTATIONS_TYPES: { Text: TEXT },
    TEXT_ANNOT_STATE_MODEL: { Review: REVIEW },
    TEXT_ANNOT_STATE: STATES,
    ParsePDFDate: (date?: string) => (date === undefined ? null : { getTime: () => Number(date) }),
    CPDFDoc: { prototype: pdf },
    CAnnotationText: { prototype },
  };
  readForeignStates({ AscPDF } as never);
  return pdf.private_AddAnnotsByInfo(infos);
};
const statesOf = (...infos: Info[]) => read(...infos).map(({ state }) => state);

describe("readForeignStates", () => {
  it("gives a note the latest state, wherever it stands in the file and whoever set it", () => {
    const { Completed, None, Rejected } = STATES;
    expect(statesOf(status(2, 1, None, 9), note(1), status(3, 1, Completed, 5))).toEqual([None]);
    expect(statesOf(note(1), status(2, 1, Rejected, 5), status(3, 2, Completed, 9))).toEqual([Completed]);
  });

  it("takes a state without a date as the oldest, and of two such the later one", () => {
    const { Completed, Rejected } = STATES;
    expect(statesOf(note(1), status(2, 1, Rejected, 5), status(3, 1, Completed))).toEqual([Rejected]);
    expect(statesOf(note(1), status(2, 1, Rejected), status(3, 1, Completed))).toEqual([Completed]);
  });

  it("leaves a note without a state alone, and one whose answer or marker has it", () => {
    expect(statesOf(note(1), note(2, { State: STATES.Accepted }))).toEqual([undefined, STATES.Accepted]);
    const answer = note(2, { RefTo: 1 });
    expect(statesOf(note(1), answer, status(3, 2, STATES.Completed, 5))).toEqual([undefined, undefined]);
    const marker = { ...note(1), type: HIGHLIGHT };
    expect(statesOf(marker, status(2, 1, STATES.Completed, 5))).toEqual([undefined]);
  });

  it("does not hang on states that refer to each other or to nothing", () => {
    const circle = [status(2, 3, STATES.Completed, 5), status(3, 2, STATES.Completed, 5)];
    expect(statesOf(note(1), ...circle, status(4, 99, STATES.Completed, 5))).toEqual([undefined]);
  });

  it("keeps what was decided here until another program sets a later state", () => {
    const [opened] = read(note(1), status(2, 1, STATES.Completed, 5));
    opened?.SetState(STATES.Accepted);
    expect(opened?.meta).toEqual({});
    opened?.SetState(STATES.None);
    const saved = note(1, { State: STATES.None, meta: JSON.stringify(opened?.meta) });
    expect(statesOf(saved, status(2, 1, STATES.Completed, 5))).toEqual([STATES.None]);
    const later = status(3, 1, STATES.Completed, 6);
    expect(statesOf(saved, status(2, 1, STATES.Completed, 5), later)).toEqual([STATES.Completed]);
  });

  it("keeps the other data of a note, and writes none without a foreign state", () => {
    const [foreign] = read(note(1, { meta: '{"isOO":true}' }), status(2, 1, STATES.Rejected, 5));
    foreign?.SetState(STATES.Accepted);
    expect(foreign?.meta).toEqual({ isOO: true, statusBekanntBis: 5 });
    const [own] = read(note(1));
    own?.SetState(STATES.Accepted);
    expect(own?.meta).toEqual({});
  });
});
