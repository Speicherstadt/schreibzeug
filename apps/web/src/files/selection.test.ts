import type { FileNode } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { byReason, canDrop, eachOf, everyOrNone, ranged } from "./selection";

const node = (name: string, extra: Partial<FileNode> = {}): FileNode => ({
  id: name,
  parentId: null,
  kind: "file",
  name,
  mime: null,
  size: 10,
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  trashedAt: null,
  role: "owner",
  ...extra,
});

const folder = (name: string, extra: Partial<FileNode> = {}) =>
  node(name, { kind: "folder", size: null, ...extra });

const order = ["a", "b", "c", "d", "e"];
const ids = (selection: ReadonlySet<string>) => [...selection].sort();

describe("ranged", () => {
  it("selects everything from the last box to this one, in the order on the screen", () => {
    expect(ids(ranged(order, "b", "d", new Set(["b"]), true))).toEqual(["b", "c", "d"]);
    expect(ids(ranged(order, "d", "b", new Set(["d"]), true))).toEqual(["b", "c", "d"]);
  });

  it("clears the range when the box clicked with Shift is cleared", () => {
    expect(ids(ranged(order, "b", "d", new Set(["a", "b", "c", "d", "e"]), false))).toEqual(["a", "e"]);
  });

  it("is only the one box without a last one, or when the last one has left the list", () => {
    expect(ids(ranged(order, null, "c", new Set(), true))).toEqual(["c"]);
    expect(ids(ranged(order, "gone", "c", new Set(["a"]), true))).toEqual(["a", "c"]);
  });
});

describe("everyOrNone", () => {
  it("selects all, and none once all are selected", () => {
    expect(ids(everyOrNone(order, new Set(["a"])))).toEqual(order);
    expect(ids(everyOrNone(order, new Set(order)))).toEqual([]);
  });
});

describe("eachOf", () => {
  it("runs on every node one after the other and keeps the error of each failure", async () => {
    const seen: string[] = [];
    const error = new Error("vergeben");
    const outcome = await eachOf(["a", "b", "c"], async (each) => {
      seen.push(each);
      if (each === "b") throw error;
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(outcome).toEqual({ done: ["a", "c"], failed: [{ node: "b", error }] });
  });
});

describe("byReason", () => {
  it("names a shared reason once, in the order it first came up", () => {
    const failures = [
      { name: "a", reason: "vergeben" },
      { name: "b", reason: "kein Recht" },
      { name: "c", reason: "vergeben" },
    ];
    expect(byReason(failures)).toEqual([
      { reason: "vergeben", names: ["a", "c"] },
      { reason: "kein Recht", names: ["b"] },
    ]);
  });
});

describe("canDrop", () => {
  it("takes an own folder that is not being dragged", () => {
    expect(canDrop(folder("Ziel"), [node("a")])).toBe(true);
  });

  it("refuses a file, a folder dragged onto itself and a folder of someone else", () => {
    expect(canDrop(node("x.docx"), [node("a")])).toBe(false);
    expect(canDrop(folder("Ziel"), [folder("Ziel"), node("a")])).toBe(false);
    // Only the owner of both moves (files/repository.ts updateNode).
    expect(canDrop(folder("Geteilt", { role: "edit" }), [node("a")])).toBe(false);
    expect(canDrop(folder("Ansehen", { role: "view" }), [node("a")])).toBe(false);
  });
});
