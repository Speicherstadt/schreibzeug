import { chmod, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { apiErrorSchema, folderListingSchema, nodeSchema } from "@schreibzeug/files-api";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { type Local, startLocal } from "./harness";

/** Ordner und Dateien, für die der Person die Rechte fehlen (#775), mit echten Rechten auf der Platte. */

// Für root gelten die Rechte nicht: So läuft auch ein Testlauf als root als jemand ohne Sonderrechte.
const asRoot = process.geteuid?.() === 0;
const NOBODY = 65534;
beforeAll(() => {
  if (asRoot) process.seteuid?.(NOBODY);
});
afterAll(() => {
  if (asRoot) process.seteuid?.(0);
});

let local: Local;
/** Was ein Test zumachte, wieder auf, sonst lässt es sich nicht aufräumen. */
let closed: string[];
const allow = async (path: string, mode: number) => {
  closed.push(path);
  await chmod(path, mode);
};
beforeEach(async () => {
  closed = [];
  local = await startLocal();
});
afterEach(async () => {
  for (const path of closed.reverse()) await chmod(path, 0o700);
  await local.stop();
});

const listing = async (parent = "root") =>
  folderListingSchema.parse(await (await local.request(`/api/nodes?parent=${parent}`)).json());
const idOf = async (name: string, parent = "root") => {
  const node = (await listing(parent)).children.find((child) => child.name === name);
  if (!node) throw new Error(`${name} is not listed`);
  return node.id;
};
const refusal = async (response: Response | Promise<Response>) => {
  const reply = await response;
  return [reply.status, apiErrorSchema.parse(await reply.json()).error.code];
};
const put = (id: string, text: string) =>
  local.request(`/api/files/${id}/content`, { method: "PUT", body: text });

it("says of each change that the folder is read-only, and changes nothing", async () => {
  const folder = join(local.root, "Archiv");
  await mkdir(folder);
  await writeFile(join(folder, "a.md"), "alt");
  await writeFile(join(local.root, "b.md"), "b");
  const parentId = await idOf("Archiv");
  const id = await idOf("a.md", parentId);
  const other = await idOf("b.md");
  await allow(folder, 0o555);

  const readOnly = [403, "folder_read_only"];
  expect(await refusal(local.json("/api/folders", "POST", { parentId, name: "Neu" }))).toEqual(readOnly);
  expect(
    await refusal(local.json("/api/files/blank", "POST", { parentId, name: "Neu", format: "docx" })),
  ).toEqual(readOnly);
  expect(await refusal(local.json(`/api/nodes/${id}`, "PATCH", { name: "c.md" }))).toEqual(readOnly);
  expect(await refusal(local.json(`/api/nodes/${id}`, "PATCH", { parentId: null }))).toEqual(readOnly);
  expect(await refusal(local.json(`/api/nodes/${other}`, "PATCH", { parentId }))).toEqual(readOnly);
  expect(await refusal(local.request(`/api/files/${id}/copy`, { method: "POST" }))).toEqual(readOnly);
  expect(await refusal(put(id, "neu"))).toEqual(readOnly);

  expect(await readdir(folder)).toEqual(["a.md"]);
  expect(await readFile(join(folder, "a.md"), "utf8")).toBe("alt");
  expect(await readdir(local.root)).toEqual(expect.arrayContaining(["Archiv", "b.md"]));
});

it("says that a file must not be read, also when it is copied", async () => {
  await writeFile(join(local.root, "geheim.md"), "x");
  const id = await idOf("geheim.md");
  await allow(join(local.root, "geheim.md"), 0);

  const unreadable = [403, "file_unreadable"];
  expect(await refusal(local.request(`/api/files/${id}/content`))).toEqual(unreadable);
  expect(await refusal(local.request(`/api/files/${id}/copy`, { method: "POST" }))).toEqual(unreadable);
  expect(await readdir(local.root)).toEqual(["geheim.md"]);
});

// 444: Die Namen sind zu lesen, aber nichts über die Dateien.
it.each(["000", "444"])(
  "says that a folder must not be read instead of showing it empty (mode %s)",
  async (mode) => {
    const folder = join(local.root, "Zu");
    await mkdir(folder);
    await writeFile(join(folder, "a.md"), "x");
    const id = await idOf("Zu");
    const inside = await idOf("a.md", id);
    await allow(folder, Number.parseInt(mode, 8));

    expect(await refusal(local.request(`/api/nodes?parent=${id}`))).toEqual([403, "folder_unreadable"]);
    // Eine Datei darin ist nicht verschwunden.
    expect(await refusal(local.request(`/api/nodes/${inside}`))).toEqual([403, "folder_unreadable"]);
    expect(await refusal(put(inside, "neu"))).toEqual([403, "folder_unreadable"]);
  },
);

it("says that the folder itself must not be read, in the list and under recent files", async () => {
  await writeFile(join(local.root, "a.md"), "x");
  await allow(local.root, 0);
  expect(await refusal(local.request("/api/nodes?parent=root"))).toEqual([403, "folder_unreadable"]);
  expect(await refusal(local.request("/api/recent"))).toEqual([403, "folder_unreadable"]);
});

it("does not say that of a folder with only a link to a place that must not be read", async () => {
  const [folder, closedFolder] = [join(local.root, "Offen"), join(local.root, "Zu")];
  await mkdir(folder);
  await mkdir(closedFolder);
  await writeFile(join(closedFolder, "a.md"), "x");
  await symlink(join(closedFolder, "a.md"), join(folder, "Link.md"));
  const id = await idOf("Offen");
  await allow(closedFolder, 0);
  expect((await listing(id)).children).toEqual([]);
});

it("finds and lists the other files when a folder among them must not be read", async () => {
  for (const name of ["A zu", "B offen"]) {
    await mkdir(join(local.root, name));
    await writeFile(join(local.root, name, "x.md"), "x");
  }
  const id = await idOf("x.md", await idOf("B offen"));
  await allow(join(local.root, "A zu"), 0);

  const recent = nodeSchema.array().parse(await (await local.request("/api/recent")).json());
  expect(recent.map((node) => node.id)).toEqual([id]);
  expect((await listing()).children.map((node) => node.name)).toEqual(["A zu", "B offen"]);
  // Nach einem Neustart kennt der Server die Kennung nicht mehr und sucht sie.
  const again = await startLocal({ root: local.root });
  const found = nodeSchema.parse(await (await again.request(`/api/nodes/${id}`)).json());
  await again.stop();
  expect(found.name).toBe("x.md");
});
