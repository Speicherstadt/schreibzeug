import { nodeSchema, SESSION_SAVE_HEADER } from "@schreibzeug/files-api";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createHub, type HubUser } from "../src/collab/hub";
import { startServer } from "./harness";
import { change } from "./journal-harness";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
const USER: HubUser = { id: "anna", name: "Anna" };

/** Anna speichert Version 2 aus ihrer Sitzung und verliert die Verbindung; ihr Tab hält noch einen Rest. */
const setup = async () => {
  const hub = createHub({ access: async () => ({ version: 1, role: "owner" }) });
  const server = await startServer({ collab: { hub, upgradeWebSocket } });
  const cookie = await server.signUp("Anna");
  const form = new FormData();
  form.set("file", new File([bytesOf("x")], "geteilt.docx"));
  const created = await server.app.request("/api/files", { method: "POST", body: form, headers: { cookie } });
  const { id } = nodeSchema.parse(await created.json());
  const messages: Array<Record<string, unknown>> = [];
  const anna = (await hub.open(id, USER, (message) => messages.push(message))) as string;
  hub.message(anna, { type: "auth", user: { id: USER.id } });
  hub.message(anna, change(["a1"]));
  const headers = {
    cookie,
    [SESSION_SAVE_HEADER]: `1:1:${messages[0]?.key}`,
    "x-schreibzeug-session-cuts": "0",
    "x-schreibzeug-session-member": anna,
  };
  const put = (body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>, head: Record<string, string>) =>
    server.app.request(
      new Request(`http://localhost/api/files/${id}/content`, {
        method: "PUT",
        body,
        headers: head,
        duplex: "half",
      } as RequestInit),
    );
  expect((await put(bytesOf("a1"), headers)).status).toBe(200);
  hub.close(anna);
  return { server, cookie, headers, put, id };
};

let s: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  s = await setup();
});
afterEach(() => s.server.stop());

it("nennt dem Relay die neueste Version, und die Kopie mit dem Rest kommt an", async () => {
  expect((await s.put(bytesOf("a1 mit Rest"), s.headers)).status).toBe(200);
});

it("sieht eine Version von außen auch, wenn sie während des Hochladens kam", async () => {
  const upload = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      await upload.promise;
      controller.enqueue(bytesOf("mit Rest"));
      controller.close();
    },
  });
  const slow = s.put(body, { ...s.headers, "content-length": "8" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await s.put(bytesOf("von außen"), { cookie: s.cookie })).status).toBe(200);
  upload.resolve();
  expect((await slow).status).toBe(409);
});

it("wer die Kennung von jemand anderem nennt, speichert nicht an dessen Stelle", async () => {
  const ben = await s.server.signUp("Ben");
  const shared = await s.server.app.request(`/api/nodes/${s.id}/shares`, {
    method: "PUT",
    headers: { cookie: s.cookie, "content-type": "application/json" },
    body: JSON.stringify({ email: "ben@example.org", role: "edit" }),
  });
  expect(shared.ok).toBe(true);
  // Annas Kennung steht in `participants`, das jeder in der Sitzung bekommt.
  expect((await s.put(bytesOf("a1 und Bens Text"), { ...s.headers, cookie: ben })).status).toBe(409);
  expect((await s.put(bytesOf("a1 mit Rest"), s.headers)).status).toBe(200);
});
