import { nodeSchema, sessionSaveHeaders } from "@schreibzeug/files-api";
import type { UpgradeWebSocket } from "hono/ws";
import { expect, it } from "vitest";
import { joinSession, type SocketLike } from "../../../packages/editor-core/src/collab";
import { createHub } from "../src/collab/hub";
import { roleOf } from "../src/files/access";
import { startServer, type TestServer } from "./harness";

const change = (text: string) => ({
  type: "saveChanges",
  changes: JSON.stringify([text]),
  startSaveChanges: true,
  endSaveChanges: true,
});

/** So lange, bis alles gelaufen ist, was Hub und Kanal nacheinander anstoßen. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/**
 * Wer die Datei zwischen einem Abriss und dem nächsten Versuch verlässt, darf keine Verbindung
 * hinterlassen: Sie hielte die Sitzung an der alten Version offen. Ersetzt danach jemand die Datei von
 * außen, öffnete der nächste Editor die alte Version, und sein Speichern überschriebe die neue.
 */
it("lets the next editor open a file replaced after someone left it while reconnecting", async () => {
  const state = {} as { server: TestServer };
  // The relay as main.ts builds it.
  const hub = createHub({
    access: async (fileId, userId) => {
      const found = roleOf(state.server.db, userId, fileId);
      return found?.node.kind === "file" && found.node.version !== null
        ? { version: found.node.version, role: found.role }
        : null;
    },
  });
  const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
  state.server = await startServer({ collab: { hub, upgradeWebSocket } });
  const { server } = state;
  try {
    const cookie = await server.signUp("Anna");
    const user = await server.auth.api.getSession({ headers: new Headers({ cookie }) });
    const userId = user?.user.id as string;
    const form = new FormData();
    form.set("file", new File(["alt"], "geteilt.docx"));
    const created = await server.app.request("/api/files", {
      method: "POST",
      body: form,
      headers: { cookie },
    });
    const { id: fileId } = nodeSchema.parse(await created.json());
    const put = async (text: string, headers: Record<string, string> = {}) => {
      const body = new TextEncoder().encode(text);
      const url = `/api/files/${fileId}/content`;
      return (await server.app.request(url, { method: "PUT", body, headers: { cookie, ...headers } })).status;
    };
    const read = async (version?: number) => {
      const query = version === undefined ? "" : `?version=${version}`;
      return (
        await server.app.request(`/api/files/${fileId}/content${query}`, { headers: { cookie } })
      ).text();
    };

    /** Ein Editor: sein Kanal am Hub, seine Kopie (hier der Text und die Änderungen dahinter), sein Speichern. */
    const open = async (name: string) => {
      const due: Array<() => void> = [];
      const links: Array<{ drop: () => Promise<void> }> = [];
      const createSocket = () => {
        const socket: SocketLike = {
          send: (json) => void id.then((open) => open && hub.message(open, JSON.parse(json))),
          close: () => void id.then((open) => open && hub.close(open)),
          onopen: null,
          onmessage: null,
          onclose: null,
        };
        const send = (message: object) => socket.onmessage?.({ data: JSON.stringify(message) });
        const id = Promise.resolve().then(() => hub.open(fileId, { id: userId, name }, send));
        const drop = async () => {
          hub.close((await id) as string);
          socket.onclose?.({ code: 1006 });
        };
        links.push({ drop });
        return socket;
      };
      const channel = await joinSession("ws://x", { createSocket, setTimer: (run) => due.push(run) });
      const log: string[] = [];
      channel.observe((json) => {
        const message = JSON.parse(json);
        if (message.type === "authChanges")
          log.push(...message.changes.map(({ change }: { change: string }) => JSON.parse(change)));
      });
      channel.listen({ open: () => {}, message: () => {}, lost: () => {}, restarted: () => {} });
      const base = await read(channel.baseVersion);
      channel.send(JSON.stringify({ type: "auth", user: { id: userId }, openCmd: { url: "blob:x" } }));
      await settle();
      return {
        close: channel.close,
        drop: () => links.at(-1)?.drop(),
        retry: () => {
          for (const run of due.splice(0)) run();
        },
        type: (text: string) => {
          log.push(text);
          channel.send(JSON.stringify(change(text)));
        },
        save: () => {
          const { baseVersion, key } = channel;
          return put([base, ...log].join(" "), sessionSaveHeaders({ baseVersion, key, index: log.length }));
        },
      };
    };

    // Anna schreibt, alles ist gespeichert. Dann reißt die Verbindung ab, und sie verlässt die Datei.
    const anna = await open("Anna");
    anna.type("von Anna");
    await settle();
    expect(await anna.save()).toBe(200);
    expect(await read()).toBe("alt von Anna");
    await anna.drop();
    anna.close();
    anna.retry();
    await settle();

    // Die Datei wird außerhalb jeder Sitzung ersetzt; dann öffnet sie der nächste Editor und speichert.
    expect(await put("ersetzt")).toBe(200);
    const ben = await open("Ben");
    ben.type("von Ben");
    await settle();
    expect(await ben.save()).toBe(200);
    expect(await read()).toBe("ersetzt von Ben");
  } finally {
    await server.stop();
  }
}, 20_000);
