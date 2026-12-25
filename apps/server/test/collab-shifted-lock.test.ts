import { describe, expect, it } from "vitest";
import { createSession, type Incoming, receive, type Session } from "../src/collab/session";
import { switchAll } from "./switching";

const NOW = 1_800_000_000_000;
const send = (session: Session, who: string, data: Incoming) =>
  switchAll(receive(session, who, data, NOW), NOW);
const auth = (id: string): Incoming => ({ type: "auth", user: { id, username: id }, editorType: 1 });
const cell = (guid: string, row: number, column = 0, sheetId = "s1") => ({
  guid,
  sheetId,
  type: 1,
  subType: null as number | null,
  rangeOrObjectId: { c1: column, r1: row, c2: column, r2: row },
});
const ask = (...block: unknown[]): Incoming => ({ type: "getLock", block });

const ADD = 1;
const REMOVE = 2;
/** Eine Zeile oder Spalte je Eintrag (cell/model/CollaborativeEditing.js getRecalcIndexSave). */
const step = (_recalcType: number, _position: number, isForeign = false) => ({
  _recalcType,
  _position,
  _count: 1,
  m_bIsSaveIndex: isForeign,
});
const saved = (info: unknown): Incoming => ({
  type: "saveChanges",
  changes: JSON.stringify(["x"]),
  startSaveChanges: true,
  endSaveChanges: true,
  releaseLocks: true,
  excelAdditionalInfo: typeof info === "string" ? info : JSON.stringify(info),
});
const rows = (...steps: object[]) => ({ indexCols: null, indexRows: { s1: { _arrElements: steps } } });

/** Anna schreibt in A5 (Zeile 4 ab 0); Ben hat gespeichert, was `info` beschreibt. */
const afterBensSave = (info: unknown, annas: object = cell("anna-1", 4)) => {
  const both = send(send(createSession("file", 1, "key"), "a", auth("anna")).session, "b", auth("ben"));
  return send(send(both.session, "a", ask(annas)).session, "b", saved(info)).session;
};
const getsCell = (session: Session, row: number, column = 0) =>
  "ben-1" in send(session, "b", ask(cell("ben-1", row, column))).session.locks;

/** Sonst lehnte das Relay eine freie Zelle ab, und was dort getippt wird, ginge verloren (#390). */
describe("someone else's lock after rows or columns moved", () => {
  it("follows its cell when a row is inserted above", () => {
    const session = afterBensSave(rows(step(ADD, 0)));
    expect(getsCell(session, 4)).toBe(true);
    expect(getsCell(session, 5)).toBe(false);
  });

  it("follows every step in turn, as the engine counts them", () => {
    // Zwei Zeilen über der 2., dann eine darunter weg, dann eine unter Annas Zelle: 4 → 5 → 6 → 5 → 5.
    const session = afterBensSave(rows(step(ADD, 1), step(ADD, 1), step(REMOVE, 3), step(ADD, 9)));
    expect(session.locks["anna-1"]?.block).toMatchObject({ rangeOrObjectId: { r1: 5, r2: 5, c1: 0, c2: 0 } });
  });

  it("follows inserted columns", () => {
    const session = afterBensSave({ indexCols: { s1: { _arrElements: [step(ADD, 0)] } }, indexRows: null });
    expect(getsCell(session, 4, 0)).toBe(true);
    expect(getsCell(session, 4, 1)).toBe(false);
  });

  it.each([
    ["on another sheet", { indexRows: { s2: { _arrElements: [step(ADD, 0)] } } }],
    ["from someone else's changes, which already counted", rows(step(ADD, 0, true))],
    ["that make no sense", rows({ _recalcType: ADD, _position: "0" }, { _position: 0 })],
    ["without a list", { indexRows: { s1: { _arrElements: 5 } }, indexCols: 7 }],
    ["that are no JSON", "{"],
    ["that are null", "null"],
  ])("stays where it is for steps %s", (_name, info) => {
    const session = afterBensSave(info);
    expect(getsCell(session, 4)).toBe(false);
    expect(getsCell(session, 5)).toBe(true);
  });

  it("stays where it is if it is for inserting rows, as in DocsCoServer", () => {
    const inserting = { ...cell("anna-1", 4), subType: 4 };
    const session = afterBensSave(rows(step(ADD, 0)), inserting);
    expect(session.locks["anna-1"]?.block).toEqual(inserting);
  });

  /** JSON kann ein Objekt liefern, das sich weder vergleichen noch in Text wandeln lässt. */
  const BROKEN = { valueOf: 1, toString: 1 };
  it.each([
    ["range", { ...cell("anna-1", 4), rangeOrObjectId: { c1: 0, c2: 0, r1: BROKEN, r2: BROKEN } }],
    ["sheet", { ...cell("anna-1", 4), sheetId: BROKEN }],
  ])("does not keep others from saving and typing with a broken %s", (_name, broken) => {
    const session = afterBensSave(rows(step(ADD, 0)), broken);
    expect(session.changes).toHaveLength(1);
    expect(getsCell(session, 4)).toBe(true);
  });
});
