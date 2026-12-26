import type { FileNode } from "@schreibzeug/files-api";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { fileKeys } from "../api/files";
import { knownFolderName } from "./known-name";

const folder = (id: string, name: string): FileNode => ({
  id,
  parentId: null,
  kind: "folder",
  name,
  mime: null,
  size: null,
  version: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  trashedAt: null,
  role: "view",
});

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
});

describe("knownFolderName", () => {
  it("takes the name from what others shared", () => {
    client.setQueryData(fileKeys.shared, [{ ...folder("a", "Angebote"), ownerName: "Anna" }]);
    expect(knownFolderName(client, "a")).toBe("Angebote");
  });

  it("takes it from the folder above, the folders of a path and the search", () => {
    client.setQueryData(fileKeys.folder("b"), {
      folder: folder("b", "Kunden"),
      path: [folder("a", "Angebote"), folder("b", "Kunden")],
      children: [folder("c", "Meyer")],
    });
    client.setQueryData(fileKeys.search("ar"), [{ ...folder("d", "Archiv"), path: [] }]);
    expect(["a", "b", "c", "d"].map((id) => knownFolderName(client, id))).toEqual([
      "Angebote",
      "Kunden",
      "Meyer",
      "Archiv",
    ]);
  });

  it("takes the newest list when a folder was renamed in between", () => {
    client.setQueryData(
      fileKeys.folder(null),
      {
        folder: null,
        path: [],
        children: [folder("a", "Neu")],
      },
      { updatedAt: 2000 },
    );
    client.setQueryData(fileKeys.search("alt"), [{ ...folder("a", "Alt"), path: [] }], { updatedAt: 1000 });
    expect(knownFolderName(client, "a")).toBe("Neu");
  });

  it("takes the newest list also over the older answer of the folder itself", () => {
    client.setQueryData(
      fileKeys.folder("a"),
      { folder: folder("a", "Alt"), path: [folder("a", "Alt")], children: [] },
      { updatedAt: 1000 },
    );
    client.setQueryData(fileKeys.shared, [{ ...folder("a", "Neu"), ownerName: "Anna" }], { updatedAt: 2000 });
    expect(knownFolderName(client, "a")).toBe("Neu");
  });

  it("knows nothing of a folder no list shows, nor from a list that has not loaded", async () => {
    client.setQueryData(fileKeys.shares("a"), [{ userId: "a", name: "Ben" }]);
    await client.prefetchQuery({
      queryKey: fileKeys.shared,
      queryFn: () => Promise.reject(new Error()),
      retry: false,
    });
    expect(knownFolderName(client, "a")).toBeUndefined();
  });
});
