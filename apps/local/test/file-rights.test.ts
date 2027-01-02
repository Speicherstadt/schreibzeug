import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import { chmod, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folderListingSchema } from "@schreibzeug/files-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeWhole } from "../src/disk-steps";
import { type Local, startLocal } from "./harness";

/** Gespeichert wird in eine neue Datei, die den Platz der alten einnimmt. Wer die alte lesen darf, darf die neue lesen, sonst niemand. */

vi.mock("node:fs/promises", { spy: true });

let local: Local;
let id: string;
let target: string;
beforeEach(async () => {
  local = await startLocal();
  target = join(local.root, "a.md");
  await writeFile(target, "alt");
  const { children } = folderListingSchema.parse(
    await (await local.request("/api/nodes?parent=root")).json(),
  );
  id = children[0]?.id ?? "";
});
afterEach(async () => {
  vi.resetAllMocks();
  await local.stop();
});

const save = async () => {
  const reply = await local.request(`/api/files/${id}/content`, { method: "PUT", body: "neu" });
  expect(reply.status).toBe(200);
  expect(await readFile(target, "utf8")).toBe("neu");
  expect(await readdir(local.root)).toEqual(["a.md"]);
};
const rightsOf = async (path: string) => ((await stat(path)).mode & 0o777).toString(8);

/** Eine Gruppe, die es hier nicht geben muss: Nur die Auskunft über die alte Datei nennt sie. */
const OTHER_GROUP = 424242;
const belongsToOtherGroup = async () => {
  const actual = await vi.importActual<typeof fs>("node:fs/promises");
  const told = async (path: unknown): Promise<Stats> => {
    const stats = await actual.stat(String(path));
    return String(path) === target ? Object.assign(stats, { gid: OTHER_GROUP }) : stats;
  };
  vi.mocked(fs.stat).mockImplementation(told as typeof fs.stat);
};

// Windows kennt diese Rechte nicht, dort erbt die Datei die des Ordners.
const onPosix = it.skipIf(process.platform === "win32");

onPosix.each(["600", "640", "664", "444"])(
  "keeps the rights to the file when it is saved (%s)",
  async (rights) => {
    await chmod(target, rights);
    await save();
    expect(await rightsOf(target)).toBe(rights);
    await save();
    expect(await rightsOf(target)).toBe(rights);
  },
);

onPosix("never lets others read a private file, not even while it is being written", async () => {
  await chmod(target, 0o600);
  const actual = await vi.importActual<typeof fs>("node:fs/promises");
  const seen: string[] = [];
  vi.mocked(fs.writeFile).mockImplementation(async (path, ...rest) => {
    await actual.writeFile(path, ...rest);
    seen.push(await rightsOf(String(path)));
  });
  await save();
  expect(seen).toEqual(["600"]);
});

onPosix("leaves the file to its group", async () => {
  await chmod(target, 0o660);
  await belongsToOtherGroup();
  vi.mocked(fs.chown).mockResolvedValue();
  await save();
  expect(vi.mocked(fs.chown).mock.calls.map(([, , gid]) => gid)).toEqual([OTHER_GROUP]);
  expect(await rightsOf(target)).toBe("660");
});

onPosix("is still private when it is left to its group", async () => {
  await chmod(target, 0o660);
  await belongsToOtherGroup();
  const seen: string[] = [];
  vi.mocked(fs.chown).mockImplementation(async (path) => {
    seen.push(await rightsOf(String(path)));
  });
  await save();
  expect(seen).toEqual(["600"]);
});

// Wer in der alten Gruppe war, zählt danach zu allen anderen.
onPosix("keeps a group locked out when the file cannot be left to it", async () => {
  await chmod(target, 0o604);
  await belongsToOtherGroup();
  vi.mocked(fs.chown).mockRejectedValue(Object.assign(new Error("EPERM"), { code: "EPERM" }));
  await save();
  expect(await rightsOf(target)).toBe("600");
});

it("saves nothing when the rights of the file cannot be read", async () => {
  await chmod(target, 0o600);
  vi.mocked(fs.stat).mockRejectedValue(Object.assign(new Error("EIO"), { code: "EIO" }));
  await expect(writeWhole(target, new TextEncoder().encode("neu"))).rejects.toThrow("EIO");
  expect(await readdir(local.root)).toEqual(["a.md"]);
  expect(await readFile(target, "utf8")).toBe("alt");
});

// Die Gruppe darf nur setzen, wer selbst darin ist (chown(2)).
onPosix("gives no other group the rights when the file cannot be left to its own", async () => {
  await chmod(target, 0o664);
  await belongsToOtherGroup();
  vi.mocked(fs.chown).mockRejectedValue(Object.assign(new Error("EPERM"), { code: "EPERM" }));
  await save();
  expect(await rightsOf(target)).toBe("644");
});

// Etwa auf einem Netzlaufwerk, das keine Rechte kennt.
onPosix("saves even when the rights cannot be set, and then only for the person", async () => {
  await chmod(target, 0o644);
  vi.mocked(fs.chmod).mockRejectedValue(Object.assign(new Error("EPERM"), { code: "EPERM" }));
  await save();
  expect(await rightsOf(target)).toBe("600");
});

onPosix("keeps a copy of a private file private", async () => {
  await chmod(target, 0o600);
  expect((await local.request(`/api/files/${id}/copy`, { method: "POST" })).status).toBe(201);
  expect(await rightsOf(join(local.root, "a (Kopie).md"))).toBe("600");
});
