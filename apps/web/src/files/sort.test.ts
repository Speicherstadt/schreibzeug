import type { FileNode } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { ariaSortOf, nextSort, parseSort, sortNodes, sortStorage, stringifySort } from "./sort";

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

const names = (nodes: FileNode[]) => nodes.map((each) => each.name);

describe("sortNodes", () => {
  const list = [
    node("b.docx", { size: 300, updatedAt: "2026-03-01T00:00:00.000Z" }),
    folder("Zeta", { updatedAt: "2026-05-01T00:00:00.000Z" }),
    node("Angebot 10.docx", { size: 100, updatedAt: "2026-02-01T00:00:00.000Z" }),
    node("angebot 9.docx", { size: 200, updatedAt: "2026-04-01T00:00:00.000Z" }),
    folder("alpha", { updatedAt: "2026-01-15T00:00:00.000Z" }),
  ];

  it("keeps the order it got when nothing is chosen", () => {
    expect(names(sortNodes(list, null))).toEqual(names(list));
  });

  it("sorts by name as people read it, folders on top, either way round", () => {
    expect(names(sortNodes(list, { column: "name", direction: "asc" }))).toEqual([
      "alpha",
      "Zeta",
      "angebot 9.docx",
      "Angebot 10.docx",
      "b.docx",
    ]);
    expect(names(sortNodes(list, { column: "name", direction: "desc" }))).toEqual([
      "Zeta",
      "alpha",
      "b.docx",
      "Angebot 10.docx",
      "angebot 9.docx",
    ]);
  });

  it("sorts by the last change, folders still on top", () => {
    expect(names(sortNodes(list, { column: "changed", direction: "desc" }))).toEqual([
      "Zeta",
      "alpha",
      "angebot 9.docx",
      "b.docx",
      "Angebot 10.docx",
    ]);
  });

  it("sorts what lies in the trash by when it went there, as the table shows it", () => {
    const trashed = [
      node("früh", { updatedAt: "2026-06-01T00:00:00.000Z", trashedAt: "2026-07-01T00:00:00.000Z" }),
      node("spät", { updatedAt: "2026-01-01T00:00:00.000Z", trashedAt: "2026-08-01T00:00:00.000Z" }),
    ];
    expect(names(sortNodes(trashed, { column: "changed", direction: "desc" }))).toEqual(["spät", "früh"]);
  });

  it("sorts by size; folders, which have none, by name", () => {
    expect(names(sortNodes(list, { column: "size", direction: "desc" }))).toEqual([
      "alpha",
      "Zeta",
      "b.docx",
      "angebot 9.docx",
      "Angebot 10.docx",
    ]);
    expect(names(sortNodes(list, { column: "size", direction: "asc" }))).toEqual([
      "alpha",
      "Zeta",
      "Angebot 10.docx",
      "angebot 9.docx",
      "b.docx",
    ]);
  });

  it("leaves the list it got as it was", () => {
    const before = names(list);
    sortNodes(list, { column: "name", direction: "asc" });
    expect(names(list)).toEqual(before);
  });
});

describe("nextSort", () => {
  it("turns the chosen column round", () => {
    expect(nextSort({ column: "name", direction: "asc" }, "name")).toEqual({
      column: "name",
      direction: "desc",
    });
    expect(nextSort({ column: "size", direction: "desc" }, "size")).toEqual({
      column: "size",
      direction: "asc",
    });
  });

  it("starts a new column where people look first: A to Z, newest, largest", () => {
    expect(nextSort(null, "name")).toEqual({ column: "name", direction: "asc" });
    expect(nextSort({ column: "name", direction: "asc" }, "changed")).toEqual({
      column: "changed",
      direction: "desc",
    });
    expect(nextSort(null, "size")).toEqual({ column: "size", direction: "desc" });
  });
});

describe("ariaSortOf", () => {
  it("marks only the column the list is sorted by", () => {
    const sort = { column: "changed", direction: "desc" } as const;
    expect(ariaSortOf(sort, "changed")).toBe("descending");
    expect(ariaSortOf({ column: "name", direction: "asc" }, "name")).toBe("ascending");
    expect(ariaSortOf(sort, "name")).toBeUndefined();
    expect(ariaSortOf(null, "name")).toBeUndefined();
  });
});

describe("stored sort", () => {
  it("reads back what it wrote, and nothing from something else", () => {
    expect(parseSort(stringifySort({ column: "size", direction: "asc" }))).toEqual({
      column: "size",
      direction: "asc",
    });
    expect(parseSort(null)).toBeNull();
    expect(parseSort("size")).toBeNull();
    expect(parseSort("colour:asc")).toBeNull();
    expect(parseSort("name:up")).toBeNull();
  });

  it("keeps one choice per list in the browser", () => {
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    sortStorage("folder").write({ column: "size", direction: "desc" }, storage);
    expect(sortStorage("folder").read(storage)).toEqual({ column: "size", direction: "desc" });
    expect(sortStorage("recent").read(storage)).toBeNull();
  });

  it("goes on without storage that refuses, as in a private window", () => {
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(sortStorage("folder").read(refusing)).toBeNull();
    expect(() => sortStorage("folder").write({ column: "name", direction: "asc" }, refusing)).not.toThrow();
  });
});
