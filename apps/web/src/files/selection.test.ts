import type { FileNode } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { canDrop, eachOf, everyOrNone, kept, ranged, toggled } from "./selection";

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

/** A refusal of the server, as api/client.ts makes it. */
const conflict = (message: string) =>
  Object.assign(new Error(message), { status: 409, error: { kind: "conflict", message } });

const order = ["a", "b", "c", "d", "e"];
const ids = (selection: ReadonlySet<string>) => [...selection].sort();

describe("toggled", () => {
  it("adds what is not selected and takes away what is", () => {
    expect(ids(toggled(new Set(["a"]), "b"))).toEqual(["a", "b"]);
    expect(ids(toggled(new Set(["a", "b"]), "a"))).toEqual(["b"]);
  });
});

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

describe("kept", () => {
  it("forgets what is no longer in the list", () => {
    const selection = new Set(["a", "gone"]);
    expect(ids(kept(selection, order))).toEqual(["a"]);
  });

  it("stays the same set when nothing left, so React keeps its state", () => {
    const selection = new Set(["a", "b"]);
    expect(kept(selection, order)).toBe(selection);
  });
});

describe("eachOf", () => {
  it("runs on every node one after the other and keeps the reason of each failure", async () => {
    const seen: string[] = [];
    const outcome = await eachOf([node("a"), node("b"), node("c")], async (each) => {
      seen.push(each.id);
      if (each.id === "b") throw conflict("Name schon vergeben");
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(outcome.done.map((each) => each.id)).toEqual(["a", "c"]);
    expect(outcome.failed).toEqual([
      { node: expect.objectContaining({ id: "b" }), reason: "Name schon vergeben" },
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
