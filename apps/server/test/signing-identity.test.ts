import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { openssl } from "@schreibzeug/pdf-sign/testing/openssl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backup } from "../src/backup";
import { readConfig } from "../src/config";
import { connect, migrateDatabase } from "../src/db/database";
import { loadSigningIdentity, SIGNING_FILE } from "../src/signing/identity";

const disk = vi.hoisted(() => ({ links: true, full: false }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const link: typeof fs.link = async (from, to) => {
    // link(2): EPERM, wenn das Dateisystem keine Hardlinks kennt, etwa exFAT.
    if (!disk.links) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    return fs.link(from, to);
  };
  const copyFile: typeof fs.copyFile = async (from, to, mode) => {
    if (!disk.full) return fs.copyFile(from, to, mode);
    // So lässt Bun das Ziel zurück, wenn die Platte beim Kopieren voll wird (auf einem tmpfs gemessen).
    await fs.writeFile(to, (await fs.readFile(from)).subarray(0, 100), { flag: "wx" });
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  return { ...fs, link, copyFile };
});

/**
 * Womit der Server signiert: die PKCS#12-Datei aus der Konfiguration, sonst ein selbst signiertes
 * Zertifikat im Datenordner, das er beim ersten Start anlegt, wie `auth-secret`.
 */

const NOW = new Date("2026-12-24T10:00:00Z");
const PASSWORD = "sehr-geheimes-passwort";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "schreibzeug-signing-"));
});
afterEach(() => {
  disk.links = true;
  disk.full = false;
  return rm(dir, { recursive: true, force: true });
});

const configured = async (p12: Uint8Array, password = PASSWORD) => {
  const path = join(dir, "firma.p12");
  await writeFile(path, p12);
  return { p12: path, password };
};

const load = async (signing?: { p12: string; password: string }) => loadSigningIdentity(signing, dir, NOW);
const errorOf = async (signing?: { p12: string; password: string }) => {
  const loaded = await load(signing);
  return loaded.ok ? "" : loaded.error;
};

describe("the certificate the server signs with", () => {
  it("is made once, kept in the data folder and readable by the server only", async () => {
    const first = await load();
    if (!first.ok) throw new Error(first.error);
    expect(first.value.name).toBe("Schreibzeug");
    const file = join(dir, SIGNING_FILE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const bytes = await readFile(file);

    const second = await load();
    expect(second.ok && second.value.certificate.serialNumber).toBe(first.value.certificate.serialNumber);
    expect(await readFile(file)).toEqual(bytes);
  });

  it("is the same for two servers that start for the first time at once", async () => {
    const loaded = await Promise.all([load(), load(), load()]);
    const kept = await load();
    if (!kept.ok) throw new Error(kept.error);
    const { serialNumber } = kept.value.certificate;
    expect(loaded.map((one) => one.ok && one.value.certificate.serialNumber)).toEqual([
      serialNumber,
      serialNumber,
      serialNumber,
    ]);
  });

  it("is made on a file system without hard links too, with the same mode and nothing left over", async () => {
    disk.links = false;
    const first = await load();
    if (!first.ok) throw new Error(first.error);
    expect(await readdir(dir)).toEqual([SIGNING_FILE]);
    expect((await stat(join(dir, SIGNING_FILE))).mode & 0o777).toBe(0o600);
    const second = await load();
    expect(second.ok && second.value.certificate.serialNumber).toBe(first.value.certificate.serialNumber);
  });

  it("leaves no half one behind when the disk fills up without hard links, so the next start works", async () => {
    disk.links = false;
    disk.full = true;
    expect(await errorOf()).toContain("ENOSPC");
    expect(await readdir(dir)).toEqual([]);
    disk.full = false;
    expect(await errorOf()).toBe("");
  });

  it("is one OpenSSL reads: 3072 bits, only for signing, without an end (RFC 5280, 4.1.2.5)", async () => {
    await load();
    openssl(dir, "pkcs12", "-in", SIGNING_FILE, "-passin", "pass:", "-nokeys", "-out", "made.pem");
    const shown = openssl(dir, "x509", "-in", "made.pem", "-noout", "-text");
    expect(shown).toContain("Public-Key: (3072 bit)");
    expect(shown).toContain("Not Before: Dec 24 10:00:00 2026 GMT");
    expect(shown).toContain("Not After : Dec 31 23:59:59 9999 GMT");
    expect(shown).toContain("Digital Signature, Non Repudiation");
    expect(shown).toContain("CA:FALSE");
    expect(openssl(dir, "verify", "-CAfile", "made.pem", "made.pem")).toContain("OK");
  });

  it("is the configured one, and then none is made", async () => {
    const loaded = await load(await configured(makeP12("Beispiel GmbH", PASSWORD)));
    expect(loaded.ok && loaded.value.name).toBe("Beispiel GmbH");
    expect(await stat(join(dir, SIGNING_FILE)).catch(() => null)).toBeNull();
  });

  it("may come from OpenSSL, with its chain", async () => {
    const root = ["-subj", "/CN=Wurzel", "-keyout", "root.key", "-out", "root.pem"];
    openssl(dir, "req", "-x509", "-newkey", "rsa:2048", "-nodes", ...root);
    openssl(
      dir,
      ...["req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=Firma", "-keyout", "f.key", "-out", "f.csr"],
    );
    openssl(
      dir,
      ...["x509", "-req", "-in", "f.csr", "-CA", "root.pem", "-CAkey", "root.key", "-CAcreateserial"],
      ...["-out", "f.pem"],
    );
    openssl(
      dir,
      ...["pkcs12", "-export", "-in", "f.pem", "-inkey", "f.key", "-certfile", "root.pem"],
      ...["-passout", `pass:${PASSWORD}`, "-out", "f.p12"],
    );
    const loaded = await load({ p12: join(dir, "f.p12"), password: PASSWORD });
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.value.name).toBe("Firma");
    expect(loaded.value.chain).toHaveLength(1);
  });

  it("says what is wrong with the configured one, without its password, and makes no other", async () => {
    const wrong = await errorOf(await configured(makeP12("Beispiel GmbH", "ein anderes")));
    expect(wrong).toContain("SCHREIBZEUG_SIGNING_PASSWORD");
    expect(wrong).not.toContain(PASSWORD);
    expect(await errorOf({ p12: join(dir, "fehlt.p12"), password: PASSWORD })).toContain("ENOENT");
    const garbage = await errorOf(await configured(new TextEncoder().encode("kein Zertifikat")));
    expect(garbage).toContain("SCHREIBZEUG_SIGNING_P12");
    expect(garbage).not.toContain(PASSWORD);
    expect(await stat(join(dir, SIGNING_FILE)).catch(() => null)).toBeNull();
  });

  it("does not replace a damaged one in the data folder in silence", async () => {
    await writeFile(join(dir, SIGNING_FILE), "halb geschrieben");
    expect(await errorOf()).toContain(SIGNING_FILE);
    expect(await readFile(join(dir, SIGNING_FILE), "utf8")).toBe("halb geschrieben");
  });

  it("says so when the one in the data folder cannot be read at all", async () => {
    // Ein Ordner an seiner Stelle; nach einer Wiederherstellung ohne chown wäre es EACCES, als root nicht nachstellbar.
    await mkdir(join(dir, SIGNING_FILE));
    const error = await errorOf();
    expect(error).toContain(SIGNING_FILE);
    expect(error).toContain("EISDIR");
  });

  it("goes into the backup with its mode, like the secret of the sessions", async () => {
    const { db, close } = connect(join(dir, "schreibzeug.db"));
    migrateDatabase(db);
    close();
    await load();
    const target = join(dir, "sicherung");
    expect(await backup({ dataDir: dir, target })).toMatchObject({ ok: true });
    expect(await readFile(join(target, SIGNING_FILE))).toEqual(await readFile(join(dir, SIGNING_FILE)));
    expect((await stat(join(target, SIGNING_FILE))).mode & 0o777).toBe(0o600);
  });
});

describe("the settings for signing", () => {
  it("reads the certificate, its password and the timestamp service; empty means unset", () => {
    expect(
      readConfig({
        SCHREIBZEUG_SIGNING_P12: "/run/secrets/firma.p12",
        SCHREIBZEUG_SIGNING_PASSWORD: PASSWORD,
        SCHREIBZEUG_TSA_URL: "http://timestamp.example.org/tsr?x=1",
      }),
    ).toMatchObject({
      ok: true,
      value: {
        signing: { p12: "/run/secrets/firma.p12", password: PASSWORD },
        tsaUrl: "http://timestamp.example.org/tsr?x=1",
      },
    });
    expect(
      readConfig({ SCHREIBZEUG_SIGNING_P12: "", SCHREIBZEUG_SIGNING_PASSWORD: "", SCHREIBZEUG_TSA_URL: "" }),
    ).toMatchObject({ ok: true, value: { signing: undefined, tsaUrl: undefined } });
    expect(readConfig({ SCHREIBZEUG_TSA_URL: "https://ich:geheim@tsa.example.org" }).ok).toBe(true);
    // Eine Datei ohne Passwort gibt es; ein Passwort ohne Datei ist halb eingerichtet.
    expect(readConfig({ SCHREIBZEUG_SIGNING_P12: "firma.p12" })).toMatchObject({
      ok: true,
      value: { signing: { p12: "firma.p12", password: "" } },
    });
  });

  it("refuses a password without a file and an address that is not http(s), never naming the value", () => {
    const half = readConfig({ SCHREIBZEUG_SIGNING_PASSWORD: PASSWORD });
    expect(half.ok ? "" : half.error).toContain("SCHREIBZEUG_SIGNING_P12");
    expect(half.ok ? "" : half.error).not.toContain(PASSWORD);
    for (const wrong of ["timestamp.example.org/geheim", "ftp://ich:geheim@tsa.example.org"]) {
      const config = readConfig({ SCHREIBZEUG_TSA_URL: wrong });
      expect(config.ok ? "" : config.error).toContain("SCHREIBZEUG_TSA_URL");
      expect(config.ok ? "" : config.error).not.toContain("geheim");
    }
  });
});

describe("starting the server", () => {
  const command = [process.execPath, resolve(import.meta.dirname, "../src/main.ts")];
  const start = async (env: Record<string, string>, run = command) => {
    const child = Bun.spawn(run, {
      env: { ...process.env, NODE_ENV: "test", SCHREIBZEUG_DATA_DIR: dir, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => child.kill(), 10_000);
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    clearTimeout(timer);
    return { code, output: stdout + stderr };
  };

  it("stops with a certificate it cannot open, before anyone could sign, and keeps the password", async () => {
    const { p12 } = await configured(makeP12("Beispiel GmbH", "ein anderes"));
    const { code, output } = await start({
      PORT: "39871",
      SCHREIBZEUG_SIGNING_P12: p12,
      SCHREIBZEUG_SIGNING_PASSWORD: PASSWORD,
    });
    expect(code).toBe(1);
    expect(output).toContain("SCHREIBZEUG_SIGNING_PASSWORD");
    expect(output).not.toContain(PASSWORD);
  }, 20_000);

  it("starts again after a first start that broke off while it wrote its certificate", async () => {
    // Höchstens ein Block je Datei (POSIX ulimit -f): Mitten im Zertifikat ist Schluss, wie bei voller Platte.
    const cut = await start({ PORT: "39872" }, ["sh", "-c", 'ulimit -f 1; exec "$0" "$1"', ...command]);
    expect(cut.code).toBe(1);
    expect(cut.output).toContain("EFBIG");
    expect(await errorOf()).toBe("");
    // Vom ersten Versuch bleibt nichts liegen, auch kein Teil des Schlüssels.
    expect(await readdir(dir)).toEqual([SIGNING_FILE]);
  }, 20_000);
});
