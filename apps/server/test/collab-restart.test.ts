import { nodeSchema, SESSION_SAVE_HEADER } from "@schreibzeug/files-api";
import type { UpgradeWebSocket } from "hono/ws";
import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { createJournal } from "../src/collab/journal";
import { startServer } from "./harness";

/** Speichern nach einem Neustart des Servers. */

const bytesOf = (text: string) => new TextEncoder().encode(text);

describe("a save after a server restart", () => {
  it("stores the only copy that holds the session's changes", async () => {
    const access = async () => ({ version: 1, role: "owner" as const });
    let current = createHub({ access });
    // Delegates to the hub of the running process; a restart replaces it (sessions live in memory).
    // biome-ignore lint/suspicious/noExplicitAny: runs against main too, where begin/abandon do not exist
    const any = () => current as any;
    const hub = {
      open: (...a: unknown[]) => any().open(...a),
      message: (...a: unknown[]) => any().message(...a),
      close: (...a: unknown[]) => any().close(...a),
      begin: (...a: unknown[]) => any().begin(...a),
      stored: (...a: unknown[]) => any().stored(...a),
      abandon: (...a: unknown[]) => any().abandon(...a),
      session: (...a: unknown[]) => any().session(...a),
    } as unknown as ReturnType<typeof createHub>;
    const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
    const server = await startServer({ collab: { hub, upgradeWebSocket } });
    try {
      const anna = await server.signUp("Anna");
      const form = new FormData();
      form.set("file", new File([bytesOf("v1")], "geteilt.docx"));
      const created = await server.app.request("/api/files", {
        method: "POST",
        body: form,
        headers: { cookie: anna },
      });
      const file = nodeSchema.parse(await created.json());

      // Anna edits alone: one change in the log, not saved yet.
      const a = (await hub.open(file.id, { id: "anna", name: "Anna" }, () => {})) as string;
      hub.message(a, { type: "auth", user: { id: "anna" } });
      hub.message(a, {
        type: "saveChanges",
        changes: '["c1"]',
        startSaveChanges: true,
        endSaveChanges: true,
      });
      expect(hub.session(file.id)?.changes.length).toBe(1);

      // The server restarts: the relay's memory is gone; Anna's socket has not come back (yet, or
      // ever: the channel stops after 20 attempts, editor-core collab.ts).
      current = createHub({ access });

      // Anna presses Ctrl+S: her engine's copy is the only one holding change c1.
      const put = await server.app.request(`/api/files/${file.id}/content`, {
        method: "PUT",
        body: bytesOf("v1+c1"),
        headers: { cookie: anna, [SESSION_SAVE_HEADER]: "1:1:3b1d6f0a-5c2e-4f7a-9d81-0e6a2c4b7f95" },
      });
      expect(put.status).toBe(200);
      const content = await server.app.request(`/api/files/${file.id}/content`, {
        headers: { cookie: anna },
      });
      expect(await content.text()).toBe("v1+c1");
    } finally {
      await server.stop();
    }
  }, 20_000);
});

describe("ein Speichern nach einem Neustart mit mitgeschriebenem Protokoll", () => {
  it("lehnt die Kopie aus einer älteren Sitzung ab und zählt die aus der wiederhergestellten", async () => {
    let version = 1;
    const access = async () => ({ version, role: "owner" as const });
    // Wie oben: der Hub des laufenden Prozesses, nach dem Start der Datenbank gebaut.
    let current: ReturnType<typeof createHub> | undefined;
    const hub = new Proxy({} as ReturnType<typeof createHub>, {
      get:
        (_, name) =>
        (...args: unknown[]) =>
          (current as unknown as Record<string | symbol, (...a: unknown[]) => unknown>)[name]?.(...args),
    });
    const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
    const server = await startServer({ collab: { hub, upgradeWebSocket } });
    const restart = () => {
      current = createHub({ access, journal: createJournal(server.db) });
    };
    restart();
    try {
      const anna = await server.signUp("Anna");
      const put = (fileId: string, body: string, header?: string) =>
        server.app.request(`/api/files/${fileId}/content`, {
          method: "PUT",
          body: bytesOf(body),
          headers: { cookie: anna, ...(header ? { [SESSION_SAVE_HEADER]: header } : {}) },
        });
      const form = new FormData();
      form.set("file", new File([bytesOf("v1")], "geteilt.docx"));
      const created = await server.app.request("/api/files", {
        method: "POST",
        body: form,
        headers: { cookie: anna },
      });
      const file = nodeSchema.parse(await created.json());
      // Ein Tab der Sitzung an Version 1 bleibt offen; die Datei wird danach als Version 2 gespeichert.
      const old = (await hub.open(file.id, { id: "anna", name: "Anna" }, () => {})) as string;
      hub.message(old, { type: "auth", user: { id: "anna" } });
      hub.close(old);
      expect((await put(file.id, "v2")).status).toBe(200);
      version = 2;

      // Die Sitzung an Version 2 hat eine Änderung, die keine Version hält; dann der Neustart.
      const messages: Array<Record<string, unknown>> = [];
      const a = (await hub.open(file.id, { id: "anna", name: "Anna" }, (m) => messages.push(m))) as string;
      hub.message(a, { type: "auth", user: { id: "anna" } });
      hub.message(a, {
        type: "saveChanges",
        changes: '["c1"]',
        startSaveChanges: true,
        endSaveChanges: true,
      });
      const key = messages[0]?.key as string;
      restart();

      // Der alte Tab speichert seine Kopie von Version 1: Sie würde Änderung c1 verlieren.
      expect((await put(file.id, "v1+alt", `1:3:${crypto.randomUUID()}`)).status).toBe(409);
      // Die Kopie aus der Sitzung zählt als ihre.
      expect((await put(file.id, "v2+c1", `2:1:${key}`)).status).toBe(200);
      expect(hub.session(file.id)?.savedIndex).toBe(1);
    } finally {
      await server.stop();
    }
  }, 20_000);
});
