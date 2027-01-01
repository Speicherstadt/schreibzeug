import { describe, expect, it } from "vitest";
import { EDITOR_TYPE, type Locks, locksForAuth, tryLocks } from "../src/collab/locks";

const NOW = 1_800_000_000_000;
/** Die Sperren nach einer Anfrage: abgelehnt bleibt alles, wie es war (session.ts getLock). */
const acquireLocks = (locks: Locks, ...asked: [unknown[], string, number, number]): Locks =>
  tryLocks(locks, ...asked) ?? locks;
const owners = (locks: Locks) =>
  Object.fromEntries(Object.entries(locks).map(([key, lock]) => [key, lock.user]));

describe("text documents", () => {
  it("grant every new block and keep the holder of one already taken", () => {
    const anna = acquireLocks({}, ["p1"], "anna", NOW, EDITOR_TYPE.document);
    const both = acquireLocks(anna, ["p1", "p2"], "ben", NOW, EDITOR_TYPE.document);
    expect(owners(both)).toEqual({ p1: "anna", p2: "ben" });
  });
});

describe("spreadsheets", () => {
  const range = (guid: string, c1: number, r1: number, c2 = c1, r2 = r1, sheetId = "s1") => ({
    guid,
    sheetId,
    type: 1,
    subType: null,
    rangeOrObjectId: { c1, r1, c2, r2 },
  });
  const sheet = EDITOR_TYPE.spreadsheet;

  it("refuse a range that overlaps someone else's, also under a new key (#390)", () => {
    // Jede Anfrage einer Tabelle trägt eine neue Kennung; DocsCoServer vergleicht dann nicht.
    const anna = acquireLocks({}, [range("a", 0, 0, 3, 3)], "anna", NOW, sheet);
    expect(owners(acquireLocks(anna, [range("b", 1, 1)], "ben", NOW, sheet))).toEqual({ a: "anna" });
    expect(owners(acquireLocks(anna, [range("b", 4, 4)], "ben", NOW, sheet))).toEqual({
      a: "anna",
      b: "ben",
    });
  });

  it("let someone take their own cell or object again under a new key", () => {
    const cell = acquireLocks({}, [range("a", 0, 0)], "anna", NOW, sheet);
    expect(owners(acquireLocks(cell, [range("b", 0, 0)], "anna", NOW, sheet))).toEqual({
      a: "anna",
      b: "anna",
    });
    const chart = (guid: string) => ({ ...range(guid, 0, 0), type: 2, rangeOrObjectId: "chart1" });
    const held = acquireLocks({}, [chart("a")], "anna", NOW, sheet);
    expect(owners(acquireLocks(held, [chart("b")], "anna", NOW, sheet))).toEqual({ a: "anna", b: "anna" });
    expect(owners(acquireLocks(held, [chart("c")], "ben", NOW, sheet))).toEqual({ a: "anna" });
  });

  it("take nothing back when an asked-for block is held and the ranges overlap", () => {
    const held = acquireLocks({}, [range("a", 0, 0, 3, 3)], "anna", NOW, sheet);
    // Ben asks for Anna's block again together with an overlapping one: he gets neither.
    const after = acquireLocks(held, [range("a", 0, 0, 3, 3), range("b", 2, 2)], "ben", NOW, sheet);
    expect(owners(after)).toEqual({ a: "anna" });
  });

  it("let a block through when the only overlap is on another sheet", () => {
    const anna = acquireLocks({}, [range("a", 0, 0, 3, 3)], "anna", NOW, sheet);
    const ben = acquireLocks(anna, [range("b1", 9, 9)], "ben", NOW, sheet);
    // Ben asks again for his own block, plus one where Anna's range is, but on another sheet.
    const asked = [range("b1", 9, 9), range("b2", 2, 2, 2, 2, "s2")];
    expect(owners(acquireLocks(ben, asked, "ben", NOW, sheet))).toEqual({ a: "anna", b1: "ben", b2: "ben" });
  });

  it("refuse when the overlap is on the same sheet", () => {
    const anna = acquireLocks({}, [range("a", 0, 0, 3, 3)], "anna", NOW, sheet);
    const ben = acquireLocks(anna, [range("b1", 9, 9)], "ben", NOW, sheet);
    const asked = [range("b1", 9, 9), range("b2", 2, 2)];
    expect(owners(acquireLocks(ben, asked, "ben", NOW, sheet))).toEqual({ a: "anna", b1: "ben" });
  });

  it("hand the locks to auth as a list", () => {
    const held = acquireLocks({}, [range("a", 0, 0)], "anna", NOW, sheet);
    expect(locksForAuth(held, sheet)).toEqual([held.a]);
    expect(locksForAuth(held, EDITOR_TYPE.document)).toBe(held);
  });
});

describe("presentations", () => {
  const slide = (guid: string, val: string) => ({ guid, type: 2, val });
  const object = (guid: string, slideId: string, objId: string) => ({ guid, type: 1, slideId, objId });
  const deck = EDITOR_TYPE.presentation;

  it("refuse an object on a slide someone else holds when a block was already taken", () => {
    const held = acquireLocks({}, [slide("s", "slide1")], "anna", NOW, deck);
    const after = acquireLocks(
      held,
      [slide("s", "slide1"), object("o", "slide1", "shape1")],
      "ben",
      NOW,
      deck,
    );
    expect(owners(after)).toEqual({ s: "anna" });
  });

  it("refuse an object on a slide someone else holds under a new key (#390)", () => {
    const held = acquireLocks({}, [slide("s", "slide1")], "anna", NOW, deck);
    const after = acquireLocks(held, [object("o", "slide1", "shape1")], "ben", NOW, deck);
    expect(owners(after)).toEqual({ s: "anna" });
  });

  it("allow objects on another slide", () => {
    const anna = acquireLocks({}, [slide("s", "slide1")], "anna", NOW, deck);
    const ben = acquireLocks(anna, [object("o1", "slide2", "shape1")], "ben", NOW, deck);
    const asked = [object("o1", "slide2", "shape1"), object("o2", "slide2", "shape2")];
    expect(owners(acquireLocks(ben, asked, "ben", NOW, deck))).toEqual({ s: "anna", o1: "ben", o2: "ben" });
  });
});
