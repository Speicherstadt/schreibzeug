import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderListingSchema, SESSION_SAVE_HEADER } from "@schreibzeug/files-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COOKIE } from "../src/gate";
import { TOKEN } from "./harness";

/** Der lokale Server als eigener Prozess, wie ihn die Desktop-App startet (local.rs), mit einem offenen Editor. */
describe("der lokale Server endet wie der Server (apps/server shutdown.ts)", () => {
  let base: string;
  let child: Bun.Subprocess<"pipe", "pipe", "inherit">;
  let url: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "schreibzeug-local-shutdown-"));
    await Bun.write(join(base, "Dokumente", "geteilt.docx"), "v1");
    child = Bun.spawn(["bun", join(import.meta.dirname, "../src/main.ts")], {
      env: {
        ...process.env,
        SCHREIBZEUG_LOCAL_ROOT: join(base, "Dokumente"),
        SCHREIBZEUG_LOCAL_CACHE: join(base, "media"),
        SCHREIBZEUG_LOCAL_TOKEN: TOKEN,
        SCHREIBZEUG_LOCAL_EXIT_WITH_STDIN: "1",
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const { value } = await child.stdout.pipeThrough(new TextDecoderStream()).getReader().read();
    url = value?.match(/SCHREIBZEUG_LOCAL_READY (\S+)/)?.[1] as string;
  });
  afterEach(async () => {
    child.kill("SIGKILL");
    await child.exited;
    await rm(base, { recursive: true, force: true });
  });

  /** Ein Editor mit einer ungespeicherten Änderung; auf `schreibzeug:closing` speichert er. */
  const openEditor = async () => {
    const headers = { cookie: `${COOKIE}=${TOKEN}`, origin: url };
    const listing = await (await fetch(`${url}/api/nodes?parent=root`, { headers })).json();
    const id = folderListingSchema.parse(listing).children[0]?.id;
    const socket = new WebSocket(`${url.replace("http", "ws")}/api/collab/${id}`, {
      headers,
    } as unknown as string[]);
    const heard = new Set<string>();
    const session = { version: 0, key: "" };
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data));
      heard.add(message.type);
      if (message.type === "schreibzeug:session")
        Object.assign(session, { version: message.baseVersion, key: message.key });
      if (message.type !== "schreibzeug:closing") return;
      void fetch(`${url}/api/files/${id}/content`, {
        method: "PUT",
        headers: { ...headers, [SESSION_SAVE_HEADER]: `${session.version}:1:${session.key}` },
        body: "v1 und c1",
      });
    };
    const until = (type: string) => expect.poll(() => heard.has(type)).toBe(true);
    await until("license");
    socket.send(JSON.stringify({ type: "auth", user: { id: "local" } }));
    await until("schreibzeug:saved");
    const change = { type: "saveChanges", changes: '["c1"]', startSaveChanges: true, endSaveChanges: true };
    socket.send(JSON.stringify(change));
    await until("unSaveLock");
  };

  const ended = () => Promise.race([child.exited, Bun.sleep(4_000).then(() => "hängt" as const)]);
  const stored = () => Bun.file(join(base, "Dokumente", "geteilt.docx")).text();

  it("speichert bei SIGTERM", async () => {
    await openEditor();
    child.kill("SIGTERM");
    expect(await ended()).toBe(0);
    expect(await stored()).toBe("v1 und c1");
  }, 20_000);

  it("speichert, wenn die Desktop-App endet und ihre Eingabe schließt", async () => {
    await openEditor();
    child.stdin.end();
    expect(await ended()).toBe(0);
    expect(await stored()).toBe("v1 und c1");
  }, 20_000);
});
