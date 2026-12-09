import type { SearchResult } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { isSearchable, placeOf, renamableHere, searchHref, searchTermOf } from "./search";

const result = (role: SearchResult["role"], path: string[]): SearchResult => ({
  id: "n1",
  parentId: null,
  kind: "file",
  name: "Angebot.docx",
  mime: null,
  size: 1,
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  trashedAt: null,
  role,
  path,
});

const labels = { own: "Meine Dateien", shared: "Mit mir geteilt" };

describe("isSearchable", () => {
  it("searches from two characters on, not counting spaces around them", () => {
    expect(isSearchable("a")).toBe(false);
    expect(isSearchable(" a ")).toBe(false);
    expect(isSearchable("ab")).toBe(true);
  });
});

describe("searchHref and searchTermOf", () => {
  it("keep the term as written, also one the router would read as JSON", () => {
    for (const term of ["2024", "Über & unter", "true", "100%"]) {
      const href = searchHref(term);
      expect(href.startsWith("/search?q=")).toBe(true);
      expect(searchTermOf(href.slice("/search".length))).toBe(term);
    }
  });

  it("has an empty term for a missing parameter", () => {
    expect(searchTermOf("")).toBe("");
  });
});

describe("placeOf", () => {
  it("leads from the user's own files down to the folder", () => {
    expect(placeOf(result("owner", []), labels)).toBe("Meine Dateien");
    expect(placeOf(result("owner", ["Kunden", "Meyer"]), labels)).toBe("Meine Dateien / Kunden / Meyer");
  });

  it("leads from what is shared with the user for someone else's", () => {
    expect(placeOf(result("view", []), labels)).toBe("Mit mir geteilt");
    expect(placeOf(result("edit", ["Meyer"]), labels)).toBe("Mit mir geteilt / Meyer");
  });
});

describe("renamableHere", () => {
  it("offers renaming wherever the user can see the folder the hit lies in", () => {
    expect(renamableHere(result("owner", []))).toBe(true);
    expect(renamableHere(result("edit", ["Meyer"]))).toBe(true);
  });

  it("not for a node shared on its own, whose folder the server keeps from the user", () => {
    expect(renamableHere(result("edit", []))).toBe(false);
  });
});
