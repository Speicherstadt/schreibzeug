import { SEARCH_LIMIT, type SearchResult } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { isSearchable, placeOf, renamableHere, searchHref, searchStatus, searchTermOf } from "./search";

/** Suche ab zwei Zeichen, Begriff in der Adresse, Ort eines Treffers. */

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

describe("searchStatus", () => {
  it("says what the search is doing, for the eye and the screen reader", () => {
    expect(searchStatus({ searchable: false, loading: false, count: undefined })).toBe(
      "Mindestens zwei Zeichen eingeben.",
    );
    expect(searchStatus({ searchable: true, loading: true, count: 3 })).toBe("Sucht …");
    expect(searchStatus({ searchable: true, loading: false, count: 0 })).toBe("Nichts gefunden.");
    expect(searchStatus({ searchable: true, loading: false, count: 1 })).toBe("1 Treffer");
    expect(searchStatus({ searchable: true, loading: false, count: 12 })).toBe("12 Treffer");
  });

  it("says when the server stopped at its limit, and only then", () => {
    expect(SEARCH_LIMIT).toBe(50);
    expect(searchStatus({ searchable: true, loading: false, count: 50 })).toBe("50 Treffer");
    // The server sends one more than it shows when there are more (apps/server/src/files/search.ts).
    expect(searchStatus({ searchable: true, loading: false, count: 51 })).toBe(
      "Nur die ersten 50 Treffer. Ein genauerer Begriff grenzt ein.",
    );
  });
});
