import * as fs from "node:fs/promises";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { apiErrorSchema, folderListingSchema, ifMatchHeader, nodeSchema } from "@schreibzeug/files-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Local, startLocal } from "./harness";

/** Was die Platte ablehnt und sich im Test nicht herstellen lässt, mit den Fehlern des Systems nachgestellt (#775). */

vi.mock("node:fs/promises", { spy: true });

let local: Local;
let id: string;
beforeEach(async () => {
  local = await startLocal();
  await writeFile(join(local.root, "a.md"), "alt");
  const { children } = folderListingSchema.parse(
    await (await local.request("/api/nodes?parent=root")).json(),
  );
  id = children[0]?.id ?? "";
});
afterEach(async () => {
  vi.resetAllMocks();
  await local.stop();
});

const systemError = (code: string) => Object.assign(new Error(code), { code });
/** Das Schreiben bricht ab, wenn die Hälfte schon auf der Platte ist, wie ohne Platz. */
const writesHalf = (code: string) => {
  vi.mocked(fs.writeFile).mockImplementation(async (path) => {
    await Bun.write(String(path), "ha");
    throw systemError(code);
  });
  vi.mocked(fs.copyFile).mockImplementation(async (_from, to) => {
    await Bun.write(String(to), "ha");
    throw systemError(code);
  });
};
const refusal = async (response: Response | Promise<Response>) => {
  const reply = await response;
  return [reply.status, apiErrorSchema.parse(await reply.json()).error.code];
};
const save = () => local.request(`/api/files/${id}/content`, { method: "PUT", body: "neu" });
const copy = () => local.request(`/api/files/${id}/copy`, { method: "POST" });
const blank = () => local.json("/api/files/blank", "POST", { parentId: null, name: "Neu", format: "docx" });
const unchanged = async () => {
  expect(await readdir(local.root)).toEqual(["a.md"]);
  expect(await readFile(join(local.root, "a.md"), "utf8")).toBe("alt");
};

// EDQUOT: Das Kontingent der Person ist voll, etwa auf einem Netzlaufwerk.
it.each(["ENOSPC", "EDQUOT"])("says that the drive is full and leaves no half file (%s)", async (code) => {
  writesHalf(code);
  expect(await refusal(save())).toEqual([500, "disk_full"]);
  expect(await refusal(copy())).toEqual([500, "disk_full"]);
  expect(await refusal(blank())).toEqual([500, "disk_full"]);
  await unchanged();
});

// Ein Netzlaufwerk prüft die Rechte auch erst beim Schreiben, wenn die Datei schon angelegt ist.
it.each(["EACCES", "EBUSY"])("leaves no half file when it is refused halfway (%s)", async (code) => {
  writesHalf(code);
  expect((await save()).status).toBe(403);
  expect((await copy()).status).toBe(403);
  expect((await blank()).status).toBe(403);
  await unchanged();
});

it("keeps a file that took the name of the copy meanwhile", async () => {
  vi.mocked(fs.copyFile).mockImplementation(async (_from, to) => {
    await Bun.write(String(to), "von jemand anderem");
    throw systemError("EEXIST");
  });
  expect(await refusal(copy())).toEqual([409, "name_taken"]);
  expect(await readFile(join(local.root, "a (Kopie).md"), "utf8")).toBe("von jemand anderem");
});

// Etwa zwei Kopien derselben Datei zugleich: Beide fanden den Namen noch frei.
it("gives the copy the next name when its own is taken meanwhile", async () => {
  vi.mocked(fs.copyFile).mockImplementationOnce(async (_from, to) => {
    await Bun.write(String(to), "von jemand anderem");
    throw systemError("EEXIST");
  });
  const reply = await copy();
  expect(reply.status).toBe(201);
  expect(nodeSchema.parse(await reply.json()).name).toBe("a (Kopie 2).md");
  expect(await readFile(join(local.root, "a (Kopie).md"), "utf8")).toBe("von jemand anderem");
  expect(await readFile(join(local.root, "a (Kopie 2).md"), "utf8")).toBe("alt");
});

it("says that the drive is full when a new folder finds no room", async () => {
  vi.mocked(fs.mkdir).mockRejectedValue(systemError("ENOSPC"));
  expect(await refusal(local.json("/api/folders", "POST", { parentId: null, name: "Neu" }))).toEqual([
    500,
    "disk_full",
  ]);
});

it("says that a drive is read-only", async () => {
  vi.mocked(fs.writeFile).mockRejectedValue(systemError("EROFS"));
  vi.mocked(fs.copyFile).mockRejectedValue(systemError("EROFS"));
  vi.mocked(fs.mkdir).mockRejectedValue(systemError("EROFS"));
  vi.mocked(fs.rename).mockRejectedValue(systemError("EROFS"));
  const readOnly = [403, "folder_read_only"];
  expect(await refusal(save())).toEqual(readOnly);
  expect(await refusal(copy())).toEqual(readOnly);
  expect(await refusal(blank())).toEqual(readOnly);
  expect(await refusal(local.json("/api/folders", "POST", { parentId: null, name: "Neu" }))).toEqual(
    readOnly,
  );
  expect(await refusal(local.json(`/api/nodes/${id}`, "PATCH", { name: "b.md" }))).toEqual(readOnly);
  await unchanged();
});

// So lehnt Windows es ab, eine Datei zu ersetzen oder umzubenennen, die schreibgeschützt oder in Word offen ist.
it.each(["EPERM", "EACCES", "EBUSY"])(
  "does not blame the folder when only the file cannot be changed (%s)",
  async (code) => {
    vi.mocked(fs.rename).mockRejectedValue(systemError(code));
    expect(await refusal(save())).toEqual([403, "entry_locked"]);
    expect(await refusal(local.json(`/api/nodes/${id}`, "PATCH", { name: "b.md" }))).toEqual([
      403,
      "entry_locked",
    ]);
    await unchanged();
  },
);

it("says that a folder is gone instead of showing it empty", async () => {
  vi.mocked(fs.readdir).mockRejectedValue(systemError("ENOENT"));
  expect(await refusal(local.request("/api/nodes?parent=root"))).toEqual([404, "not_found"]);
});

// So lehnt Windows das Lesen ab, wenn ein Programm die Datei ohne Lesefreigabe offen hält.
it("says that another program has the file open when it cannot be read", async () => {
  const over = { "if-match": ifMatchHeader("0".repeat(64)) };
  vi.mocked(fs.readFile).mockRejectedValue(systemError("EBUSY"));
  vi.mocked(fs.open).mockRejectedValue(systemError("EBUSY"));
  vi.mocked(fs.copyFile).mockRejectedValue(systemError("EBUSY"));
  const inUse = [403, "file_in_use"];
  expect(await refusal(local.request(`/api/files/${id}/content`))).toEqual(inUse);
  expect(
    await refusal(local.request(`/api/files/${id}/content`, { method: "PUT", body: "neu", headers: over })),
  ).toEqual(inUse);
  expect(await refusal(copy())).toEqual(inUse);
});

// Ein Ordner, in dem man anlegen, aber nichts löschen oder umbenennen darf, etwa auf einem Netzlaufwerk.
it("leaves no more than the one file it could not remove", async () => {
  vi.mocked(fs.rename).mockRejectedValue(systemError("EPERM"));
  vi.mocked(fs.rm).mockRejectedValue(systemError("EPERM"));
  expect(await refusal(save())).toEqual([403, "entry_locked"]);
  expect(await readdir(local.root)).toHaveLength(2);
});

// Auf macOS bekommt die Kopie einer geschützten Datei deren Schutz mit und lässt sich nicht umbenennen.
it("copies without renaming", async () => {
  vi.mocked(fs.rename).mockRejectedValue(systemError("EPERM"));
  expect((await copy()).status).toBe(201);
  expect(await readdir(local.root)).toEqual(expect.arrayContaining(["a (Kopie).md", "a.md"]));
});

it("says that the folder is gone when something is to go into it", async () => {
  await rm(local.root, { recursive: true });
  expect(await refusal(blank())).toEqual([404, "not_found"]);
  expect(await refusal(local.json("/api/folders", "POST", { parentId: null, name: "Neu" }))).toEqual([
    404,
    "not_found",
  ]);
});
