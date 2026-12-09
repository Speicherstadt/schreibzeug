import { Database as SQLite } from "bun:sqlite";
import { copyFile, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { nodeSchema } from "@schreibzeug/files-api";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { backup } from "../src/backup";
import { collectBlobs } from "../src/blob-collection";
import { createBlobStore, sha256Of } from "../src/blobs";
import { versions } from "../src/db/schema";
import { startServer, type TestServer } from "./harness";

const SCRIPT = resolve(import.meta.dirname, "../src/backup.ts");
const MAIN = resolve(import.meta.dirname, "../src/main.ts");
// Das Passwort, mit dem der Harness Konten anlegt.
const PASSWORD = "geheim-genug";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let server: TestServer;
let vera: string;
let scratch: string;
beforeAll(async () => {
  server = await startServer();
  vera = await server.signUp("Vera");
});
afterAll(() => server?.stop());
afterEach(() => (scratch ? rm(scratch, { recursive: true, force: true }) : undefined));

const newScratch = async () => {
  scratch = await mkdtemp(join(tmpdir(), "schreibzeug-backup-"));
  return scratch;
};

const call = (path: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { cookie: vera, ...init.headers } });

const upload = async (name: string, text: string) => {
  const form = new FormData();
  form.append("file", new File([text], name, { type: "text/plain" }));
  const reply = await call("/api/files", { method: "POST", body: form });
  expect(reply.status, await reply.clone().text()).toBe(201);
  return nodeSchema.parse(await reply.json());
};

const save = async (id: string, text: string) => {
  const reply = await call(`/api/files/${id}/content`, { method: "PUT", body: text });
  expect(reply.status, await reply.clone().text()).toBe(200);
};

/** Das Skript, wie es im Container läuft: eigener Prozess, Datenordner aus der Umgebung. */
const runScript = async (...args: string[]) => {
  const child = Bun.spawn([process.execPath, SCRIPT, ...args], {
    env: { ...process.env, SCHREIBZEUG_DATA_DIR: server.dataDir },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
};

/** Jede Version und jedes Bild der Sicherung mit dem Blob, dessen SHA-256 sie nennt. */
const blobsWithout = async (folder: string): Promise<string[]> => {
  const database = new SQLite(join(folder, "schreibzeug.db"), { readonly: true });
  const named = database
    .query<{ sha256: string }, []>("SELECT sha256 FROM versions UNION SELECT sha256 FROM media")
    .all()
    .map((row) => row.sha256);
  database.close();
  const missing: string[] = [];
  for (const sha256 of named) {
    const bytes = await readFile(join(folder, "blobs", sha256.slice(0, 2), sha256)).catch(() => null);
    if (bytes === null || sha256Of(bytes) !== sha256) missing.push(sha256);
  }
  return missing;
};

const freePort = () => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  probe.stop(true);
  return port;
};

/** Startet den Server wie im Image auf dem wiederhergestellten Ordner. */
const startRestored = async (dataDir: string) => {
  const port = freePort();
  const child = Bun.spawn([process.execPath, MAIN], {
    env: { ...process.env, NODE_ENV: "test", SCHREIBZEUG_DATA_DIR: dataDir, PORT: String(port) },
    stdout: "ignore",
    stderr: "inherit",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${base}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return { base, child };
    await Bun.sleep(100);
  }
  child.kill();
  throw new Error("Der wiederhergestellte Server ist nicht gestartet.");
};

describe("Backup im laufenden Betrieb", () => {
  it("sichert, während geschrieben wird; die Wiederherstellung startet und jede Version hat ihren Blob", async () => {
    const files = await Promise.all(
      Array.from({ length: 12 }, (_, i) => upload(`Datei ${i}.txt`, `Datei ${i}.txt, Fassung 0`)),
    );
    const written = new Map(files.map((file) => [file.id, [`${file.name}, Fassung 0`]]));

    let writing = true;
    let savesDuringBackup = 0;
    const writer = (async () => {
      for (let round = 1; writing; round++) {
        for (const file of files) {
          const text = `${file.name}, Fassung ${round}`;
          written.get(file.id)?.push(text);
          await save(file.id, text);
          savesDuringBackup++;
        }
      }
    })();
    const target = join(await newScratch(), "sicherung");
    const result = await runScript(target);
    writing = false;
    await writer;

    expect(result.code, result.stderr).toBe(0);
    expect(savesDuringBackup).toBeGreaterThan(0);
    expect(await blobsWithout(target)).toEqual([]);

    const restored = await startRestored(target);
    try {
      const signIn = await fetch(`${restored.base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "vera@example.org", password: PASSWORD }),
      });
      expect(signIn.status, await signIn.clone().text()).toBe(200);
      const cookie = signIn.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0])
        .join("; ");
      for (const file of files) {
        const content = await fetch(`${restored.base}/api/files/${file.id}/content`, { headers: { cookie } });
        expect(content.status).toBe(200);
        expect(written.get(file.id)).toContain(await content.text());
      }
    } finally {
      restored.child.kill();
      await restored.child.exited;
    }
  });

  it("verliert keinen Blob, wenn die Sammlung während des Kopierens eine ausgedünnte Version entfernt", async () => {
    // Zwei Fassungen, beide drei Tage alt in derselben Stunde: Die nächste Speicherung dünnt die
    // ältere aus (files/thinning.ts). Die Schonfrist der Sammlung zählt ab dem Speichern des
    // Blobs, nicht ab dem Ausdünnen: Sein Blob ist sofort sammelbar.
    const file = await upload("Ausgedünnt.txt", "alt");
    await save(file.id, "mittel");
    const middleOfHour = new Date(Math.floor((Date.now() - 3 * DAY) / HOUR) * HOUR + HOUR / 2);
    for (const number of [1, 2])
      server.db
        .update(versions)
        .set({ createdAt: middleOfHour })
        .where(and(eq(versions.fileId, file.id), eq(versions.number, number)))
        .run();
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    const old = sha256Of(new TextEncoder().encode("alt"));

    let collected = false;
    const target = join(await newScratch(), "sicherung");
    const result = await backup({
      dataDir: server.dataDir,
      target,
      // Nach der Kopie der Datenbank, vor dem ersten Blob: speichern, ausdünnen, sammeln.
      copyBlob: async (from, to) => {
        if (!collected) {
          collected = true;
          await save(file.id, "neu");
          await collectBlobs(server.db, blobs, new Date(Date.now() + 2 * HOUR));
          expect(await blobs.get(old).catch(() => null)).toBeNull();
        }
        await copyFile(from, to);
      },
    });

    expect(collected).toBe(true);
    expect(result).toMatchObject({ ok: true });
    expect(await blobsWithout(target)).toEqual([]);
  });

  it("überschreibt kein vorhandenes Ziel (Exit-Code 2)", async () => {
    const target = join(await newScratch(), "sicherung");
    await Bun.write(join(target, "frühere.txt"), "bleibt");

    const result = await runScript(target);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(target);
    expect(await readdir(target)).toEqual(["frühere.txt"]);
  });

  it("verlangt ein Ziel (Exit-Code 2)", async () => {
    expect((await runScript()).code).toBe(2);
  });

  it("hinterlässt bei einem Fehler nichts, auch kein halbes Backup (Exit-Code 1)", async () => {
    // Ein Blob, auf den eine Version zeigt, fehlt im Datenordner: Das Backup kann nicht vollständig werden.
    const file = await upload("Kaputt.txt", "verschwunden");
    const sha256 = sha256Of(new TextEncoder().encode("verschwunden"));
    await rm(join(server.dataDir, "blobs", sha256.slice(0, 2), sha256));
    const folder = await newScratch();

    const result = await runScript(join(folder, "sicherung"));

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(sha256);
    expect(await readdir(folder)).toEqual([]);
    // Wieder heil für die übrigen Tests.
    await save(file.id, "verschwunden");
  });

  it("nimmt das Geheimnis der Sitzungen mit, nur für den Server lesbar", async () => {
    await writeFile(join(server.dataDir, "auth-secret"), "geheim\n", { mode: 0o600 });
    const target = join(await newScratch(), "sicherung");

    expect((await runScript(target)).code).toBe(0);

    expect(await readFile(join(target, "auth-secret"), "utf8")).toBe("geheim\n");
    expect((await stat(join(target, "auth-secret"))).mode & 0o777).toBe(0o600);
  });
});
