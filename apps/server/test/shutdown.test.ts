import { Database as SQLite } from "bun:sqlite";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeSchema, SESSION_SAVE_HEADER } from "@schreibzeug/files-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { change, last } from "./journal-harness";

/*
 * Der echte Server als eigener Prozess, wie im Container, mit echten WebSockets: Was ein Signal
 * auslöst, zeigt sich nur dort (Bun `server.stop()`).
 */
const MAIN = join(import.meta.dirname, "../src/main.ts");
/** So lange wartet Docker nach SIGTERM, bevor es den Prozess hart beendet (docker stop, --time). */
const DOCKER_STOP_MS = 10_000;

type Message = Record<string, unknown> & { type: string };

describe("der Server bekommt SIGTERM", () => {
  let dataDir: string;
  const running = new Set<ReturnType<typeof Bun.spawn>>();
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "schreibzeug-shutdown-"));
  });
  afterEach(async () => {
    for (const child of running) child.kill("SIGKILL");
    await Promise.all([...running].map((child) => child.exited));
    running.clear();
    await rm(dataDir, { recursive: true, force: true });
  });

  /** Ein freier Port: Der Server nimmt keinen Port 0 (config.ts). */
  const freePort = async () => {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = probe;
    await probe.stop(true);
    return String(port);
  };

  const start = async () => {
    const child = Bun.spawn(["bun", MAIN], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: await freePort(),
        SCHREIBZEUG_DATA_DIR: dataDir,
        SCHREIBZEUG_OPEN_SIGNUP: "true",
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    running.add(child);
    const lines = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
    let printed = "";
    while (!/localhost:\d+\n/.test(printed)) {
      const { value, done } = await lines.read();
      if (done) throw new Error(`The server did not start: ${printed}`);
      printed += value;
    }
    const base = printed.match(/http:\/\/localhost:\d+/)?.[0] as string;
    /** Schickt das Signal und wartet auf das Ende, höchstens so lange wie Docker. */
    const stop = async ({ again, signal = "SIGTERM" }: { again?: number; signal?: NodeJS.Signals } = {}) => {
      const since = performance.now();
      child.kill(signal);
      if (again !== undefined) setTimeout(() => child.kill("SIGTERM"), again);
      const code = await Promise.race([child.exited, Bun.sleep(DOCKER_STOP_MS).then(() => "hängt" as const)]);
      return { code, ms: performance.now() - since };
    };
    return { base, stop };
  };

  const signUp = async (base: string) => {
    const reply = await fetch(`${base}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ name: "Anna", email: "anna@example.org", password: "geheim-genug" }),
    });
    return reply.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  };

  /** Ein Server mit einer Person und ihrer Datei an Version 1. */
  const startWithFile = async () => {
    const server = await start();
    const { base } = server;
    const cookie = await signUp(base);
    const form = new FormData();
    form.set("file", new File(["v1"], "geteilt.docx"));
    const headers = { cookie, origin: base };
    const reply = await fetch(`${base}/api/files`, { method: "POST", headers, body: form });
    return { ...server, cookie, fileId: nodeSchema.parse(await reply.json()).id };
  };
  type Opened = { base: string; cookie: string; fileId: string };

  const newest = async ({ base, cookie, fileId }: Opened) => {
    const reply = await fetch(`${base}/api/files/${fileId}/content`, { headers: { cookie } });
    return { version: Number(reply.headers.get("x-schreibzeug-version")), text: await reply.text() };
  };

  /** Speichert die ersten `index` Änderungen der Sitzung; der Text kommt erst nach `uploadMs` ganz an. */
  const save = async ({ base, cookie, fileId }: Opened, key: string, index: number, uploadMs = 0) => {
    const body = new ReadableStream({
      start: async (controller) => {
        controller.enqueue(new TextEncoder().encode("v1"));
        await Bun.sleep(uploadMs);
        controller.enqueue(new TextEncoder().encode(" und das ganze Protokoll"));
        controller.close();
      },
    });
    const headers = { cookie, origin: base, [SESSION_SAVE_HEADER]: `1:${index}:${key}` };
    return (await fetch(`${base}/api/files/${fileId}/content`, { method: "PUT", headers, body })).status;
  };

  /** Ein Editor am Relay; `onClosing`: was er tut, wenn der Server sein Ende ankündigt. */
  const connect = async (
    { base, cookie, fileId }: Opened,
    { auth = {}, onClosing }: { auth?: object; onClosing?: (key: string) => void } = {},
  ) => {
    const messages: Message[] = [];
    const socket = new WebSocket(`${base.replace("http", "ws")}/api/collab/${fileId}`, {
      headers: { cookie, origin: base },
    } as unknown as string[]);
    const closed = Promise.withResolvers<number>();
    socket.onclose = ({ code }) => closed.resolve(code);
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as Message;
      messages.push(message);
      if (message.type === "schreibzeug:closing")
        onClosing?.(last(messages, "schreibzeug:session")?.key as string);
    };
    const heard = (type: string) =>
      expect.poll(() => messages.some((message) => message.type === type)).toBe(true);
    await heard("license");
    socket.send(JSON.stringify({ type: "auth", user: { id: "anna" }, ...auth }));
    await heard("schreibzeug:saved");
    return { socket, messages, heard, closed: closed.promise };
  };

  const walBytes = async () => {
    const wal = Bun.file(join(dataDir, "schreibzeug.db-wal"));
    return (await wal.exists()) ? wal.size : 0;
  };

  it("eine Version hält danach das ganze Protokoll, und der Editor kommt in seine Sitzung zurück", async () => {
    const first = await startWithFile();
    const saves: Array<Promise<number>> = [];
    const anna = await connect(first, {
      // Der Editor wandelt das Dokument erst um; solange nimmt der Server noch Anfragen an.
      onClosing: (key) => saves.push(Bun.sleep(300).then(() => save(first, key, 2))),
    });
    anna.socket.send(JSON.stringify(change(["c1", "c2"])));
    await anna.heard("unSaveLock");

    const { code, ms } = await first.stop();
    expect(code).toBe(0);
    expect(ms).toBeLessThan(4_000);
    // Das Speichern bekam seine Antwort, erst danach schloss die Verbindung (RFC 6455, 7.4.1: 1001).
    expect(await Promise.all(saves)).toEqual([200]);
    expect(await anna.closed).toBe(1001);
    // Geschlossen, nicht nur beendet: Das WAL ist leer (database.ts `close`).
    expect(await walBytes()).toBe(0);

    const second = { ...first, ...(await start()) };
    expect(await newest(second)).toEqual({ version: 2, text: "v1 und das ganze Protokoll" });
    // Dieselbe Sitzung an derselben Version: Eine andere Version hieße für den Editor neu öffnen.
    const sessionId = last(anna.messages, "auth")?.sessionId;
    const back = await connect(second, { auth: { sessionId, lastOtherSaveTime: -1 } });
    expect(back.messages[0]).toEqual(anna.messages[0]);
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    expect(last(back.messages, "schreibzeug:saved")).toMatchObject({ index: 2, length: 2 });
  }, 30_000);

  it("endet auch, wenn ein Editor nicht speichert, und ein zweites Signal ändert nichts; das Protokoll übersteht es", async () => {
    const first = await startWithFile();
    const anna = await connect(first);
    anna.socket.send(JSON.stringify(change(["c1"])));
    await anna.heard("unSaveLock");

    const { code, ms } = await first.stop({ again: 1_000 });
    expect(code).toBe(0);
    expect(ms).toBeGreaterThan(4_000);
    expect(ms).toBeLessThan(6_500);
    expect(await walBytes()).toBe(0);

    const second = { ...first, ...(await start()) };
    expect(await newest(second)).toEqual({ version: 1, text: "v1" });
    const back = await connect(second);
    expect(back.messages[0]).toEqual(anna.messages[0]);
    expect(last(back.messages, "authChanges")?.changes).toMatchObject([{ change: '"c1"' }]);
  }, 30_000);

  it("lässt ein Speichern zu Ende gehen, das am Ende der Frist noch hochlädt", async () => {
    const first = await startWithFile();
    const saves: Array<Promise<number>> = [];
    const anna = await connect(first, {
      onClosing: (key) => saves.push(Bun.sleep(4_000).then(() => save(first, key, 1, 1_800))),
    });
    anna.socket.send(JSON.stringify(change(["c1"])));
    await anna.heard("unSaveLock");
    const { code, ms } = await first.stop();
    expect(await Promise.all(saves)).toEqual([200]);
    expect(code).toBe(0);
    expect(ms).toBeLessThan(DOCKER_STOP_MS - 1_500);
  }, 30_000);

  it("lässt innerhalb der Frist auch ein Hochladen ohne offene Sitzung zu Ende gehen", async () => {
    const first = await startWithFile();
    const upload = save(first, "", 0, 3_500);
    await Bun.sleep(200);
    const { code, ms } = await first.stop();
    expect(await upload).toBe(200);
    expect(code).toBe(0);
    expect(ms).toBeLessThan(5_000);
  }, 30_000);

  it("endet auch, wenn nach der ganzen Frist noch eine Anfrage läuft, die nie fertig wird", async () => {
    const first = await startWithFile();
    const anna = await connect(first);
    anna.socket.send(JSON.stringify(change(["c1"])));
    await anna.heard("unSaveLock");
    // Alle halbe Sekunde ein Byte: Sonst beendete Bun die stille Verbindung nach zehn Sekunden selbst.
    const { base, cookie, fileId } = first;
    const body = new ReadableStream({
      pull: async (controller) => {
        await Bun.sleep(500);
        controller.enqueue(new Uint8Array(1));
      },
    });
    const headers = { cookie, origin: base };
    const upload = fetch(`${base}/api/files/${fileId}/content`, { method: "PUT", headers, body }).then(
      ({ status }) => status,
      () => "abgebrochen" as const,
    );
    await Bun.sleep(200);
    const { code, ms } = await first.stop();
    expect(await upload).toBe("abgebrochen");
    expect(code).toBe(0);
    expect(ms).toBeLessThan(DOCKER_STOP_MS - 1_500);
    expect(await walBytes()).toBe(0);
  }, 30_000);

  it("wartet auf niemanden, wenn alles gespeichert ist, und nicht ohne offene Sitzung", async () => {
    const first = await startWithFile();
    const anna = await connect(first);
    const open = await first.stop();
    expect(open.code).toBe(0);
    expect(open.ms).toBeLessThan(1_500);
    expect(await anna.closed).toBe(1001);

    // Strg+C im Terminal: derselbe Weg.
    const alone = await (await start()).stop({ signal: "SIGINT" });
    expect(alone.code).toBe(0);
    expect(alone.ms).toBeLessThan(1_500);
  }, 30_000);

  it("überhört ein Signal nicht, das schon beim Start kommt", async () => {
    const child = Bun.spawn(["bun", MAIN], {
      env: { ...process.env, NODE_ENV: "test", PORT: await freePort(), SCHREIBZEUG_DATA_DIR: dataDir },
      stdout: "ignore",
      stderr: "inherit",
    });
    running.add(child);
    // Die Datenbank liegt an, sobald der Start läuft; auf Port und Ausgabe wartet niemand.
    while (!(await Bun.file(join(dataDir, "schreibzeug.db")).exists())) await Bun.sleep(1);
    child.kill("SIGTERM");
    // Ohne Handler endete der Prozess am Signal selbst (143), als erster Prozess im Container gar nicht.
    expect(await child.exited).toBe(0);
  }, 30_000);

  it("endet auch bei einer toten Verbindung, die das Schließen nie beantwortet", async () => {
    const first = await startWithFile();
    const { host, hostname, port } = new URL(first.base);
    const socket = connectTcp(Number(port), hostname);
    socket.write(
      [
        `GET /api/collab/${first.fileId} HTTP/1.1`,
        `Host: ${host}`,
        `Origin: ${first.base}`,
        `Cookie: ${first.cookie}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Version: 13",
        `Sec-WebSocket-Key: ${btoa("0123456789abcdef")}`,
        "\r\n",
      ].join("\r\n"),
    );
    const [answer] = (await once(socket, "data")) as [Buffer];
    expect(answer.toString()).toContain("101 Switching Protocols");
    socket.pause();
    const { code, ms } = await first.stop();
    socket.destroy();
    expect(code).toBe(0);
    expect(ms).toBeLessThan(1_500);
  }, 30_000);

  it("wartet nicht länger als nötig auf eine Datenbank, aus der noch jemand liest", async () => {
    const first = await start();
    // Wie das Backup im laufenden Betrieb (backup.ts): ein zweiter Prozess in einer Transaktion.
    const reader = new SQLite(join(dataDir, "schreibzeug.db"), { readonly: true });
    reader.exec("BEGIN");
    reader.query("select count(*) from user").get();
    const cookie = await signUp(first.base);
    expect(cookie).not.toBe("");
    const { code, ms } = await first.stop();
    reader.close();
    expect(code).toBe(0);
    expect(ms).toBeLessThan(3_000);
  }, 30_000);
});
