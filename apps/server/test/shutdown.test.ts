import { mkdtemp, rm } from "node:fs/promises";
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
    const stop = async (signals = 1) => {
      const since = performance.now();
      for (let sent = 0; sent < signals; sent++) child.kill("SIGTERM");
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

  const upload = async (base: string, cookie: string) => {
    const form = new FormData();
    form.set("file", new File(["v1"], "geteilt.docx"));
    const reply = await fetch(`${base}/api/files`, {
      method: "POST",
      headers: { cookie, origin: base },
      body: form,
    });
    return nodeSchema.parse(await reply.json()).id;
  };

  const newest = async (base: string, cookie: string, fileId: string) => {
    const reply = await fetch(`${base}/api/files/${fileId}/content`, { headers: { cookie } });
    return { version: Number(reply.headers.get("x-schreibzeug-version")), text: await reply.text() };
  };

  /** Ein Editor am Relay; `onClosing`: was er tut, wenn der Server sein Ende ankündigt. */
  const connect = async (
    base: string,
    cookie: string,
    fileId: string,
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

  it("eine Version hält danach das ganze Protokoll, und der Editor kommt in seine Sitzung zurück", async () => {
    const first = await start();
    const cookie = await signUp(first.base);
    const fileId = await upload(first.base, cookie);
    const saves: Array<Promise<number>> = [];
    const anna = await connect(first.base, cookie, fileId, {
      onClosing: (key) => {
        // Der Editor wandelt das Dokument erst um; solange nimmt der Server noch Anfragen an.
        const save = Bun.sleep(300).then(() =>
          fetch(`${first.base}/api/files/${fileId}/content`, {
            method: "PUT",
            headers: { cookie, origin: first.base, [SESSION_SAVE_HEADER]: `1:2:${key}` },
            body: "v1+c1+c2",
          }),
        );
        saves.push(save.then(({ status }) => status));
      },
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
    const wal = Bun.file(join(dataDir, "schreibzeug.db-wal"));
    expect((await wal.exists()) ? wal.size : 0).toBe(0);

    const second = await start();
    expect(await newest(second.base, cookie, fileId)).toEqual({ version: 2, text: "v1+c1+c2" });
    // Dieselbe Sitzung an derselben Version: Eine andere Version hieße für den Editor neu öffnen.
    const sessionId = last(anna.messages, "auth")?.sessionId;
    const back = await connect(second.base, cookie, fileId, { auth: { sessionId, lastOtherSaveTime: -1 } });
    expect(back.messages[0]).toEqual(anna.messages[0]);
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    expect(last(back.messages, "schreibzeug:saved")).toEqual({ type: "schreibzeug:saved", index: 2 });
  }, 30_000);

  it("endet auch, wenn ein Editor nicht speichert; das Protokoll übersteht es, ein zweites Signal ändert nichts", async () => {
    const first = await start();
    const cookie = await signUp(first.base);
    const fileId = await upload(first.base, cookie);
    const anna = await connect(first.base, cookie, fileId);
    anna.socket.send(JSON.stringify(change(["c1"])));
    await anna.heard("unSaveLock");

    const { code, ms } = await first.stop(2);
    expect(code).toBe(0);
    expect(ms).toBeGreaterThan(4_000);
    expect(ms).toBeLessThan(8_000);

    const second = await start();
    expect(await newest(second.base, cookie, fileId)).toEqual({ version: 1, text: "v1" });
    const back = await connect(second.base, cookie, fileId);
    expect(back.messages[0]).toEqual(anna.messages[0]);
    expect(last(back.messages, "authChanges")?.changes).toMatchObject([{ change: '"c1"' }]);
  }, 30_000);

  it("wartet auf Text, den der Editor noch nicht gesendet hat", async () => {
    const first = await start();
    const cookie = await signUp(first.base);
    const fileId = await upload(first.base, cookie);
    const saves: Array<Promise<number>> = [];
    const answer = (pending: boolean) =>
      anna.socket.send(JSON.stringify({ type: "schreibzeug:closing", pending }));
    const anna = await connect(first.base, cookie, fileId, {
      onClosing: (key) => {
        answer(true);
        const save = Bun.sleep(600).then(() =>
          fetch(`${first.base}/api/files/${fileId}/content`, {
            method: "PUT",
            headers: { cookie, origin: first.base, [SESSION_SAVE_HEADER]: `1:0:${key}` },
            body: "v1+ungesendet",
          }),
        );
        saves.push(save.then(({ status }) => status).finally(() => answer(false)));
      },
    });
    const { code, ms } = await first.stop();
    expect(await Promise.all(saves)).toEqual([200]);
    expect(code).toBe(0);
    expect(ms).toBeLessThan(3_000);
  }, 30_000);

  it("nimmt ein Signal an, das schon beim Start kommt", async () => {
    const child = Bun.spawn(["bun", MAIN], {
      env: { ...process.env, NODE_ENV: "test", PORT: await freePort(), SCHREIBZEUG_DATA_DIR: dataDir },
      stdout: "ignore",
      stderr: "inherit",
    });
    running.add(child);
    // Die Datenbank liegt an, sobald der Start läuft; auf Port und Ausgabe wartet niemand.
    while (!(await Bun.file(join(dataDir, "schreibzeug.db")).exists())) await Bun.sleep(1);
    child.kill("SIGTERM");
    // Ohne eigenen Handler endete der Prozess am Signal selbst (als PID 1 im Container gar nicht).
    expect(await child.exited).toBe(0);
  }, 30_000);

  it("wartet auf niemanden, wenn alles gespeichert ist", async () => {
    const first = await start();
    const cookie = await signUp(first.base);
    const anna = await connect(first.base, cookie, await upload(first.base, cookie));
    const { code, ms } = await first.stop();
    expect(code).toBe(0);
    // Eine Sekunde für die Antwort, die dieser Editor nicht gibt.
    expect(ms).toBeLessThan(2_000);
    expect(await anna.closed).toBe(1001);
  }, 30_000);
});
