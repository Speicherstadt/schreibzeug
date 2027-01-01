import type { Client } from "@modelcontextprotocol/client";
import { type AgentJob, type AgentRequest, nodeSchema } from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./harness";
import { call, connect, ORIGIN, tokenFor } from "./mcp-client";

/*
 * Editing in the open tab, with the tab stood in for: it joins the server's agent hub as the web
 * app's WebSocket does (apps/server src/agent/routes.ts) and answers each job it gets. The engine's
 * part is covered by editor-core's tests and e2e/mcp-edit.spec.ts.
 */

let server: TestServer;
let anna: string;
let annaId: string;
let client: Client;
beforeAll(async () => {
  server = await startServer();
  anna = await server.signUp("Anna");
  client = await connect(server, await tokenFor(server, anna, "write"));
  const session = await (
    await server.app.request("/api/auth/get-session", { headers: { cookie: anna } })
  ).json();
  annaId = (session as { user: { id: string } }).user.id;
});
afterAll(() => server?.stop());

const document = async (name: string, cookie = anna) =>
  nodeSchema.parse(
    await (
      await server.app.request("/api/files/blank", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ name, parentId: null, format: "docx" }),
      })
    ).json(),
  );

/** A tab with the file open that answers every job with `answer` and keeps what it got. */
const openTab = (
  fileId: string,
  answer: (job: AgentJob) => { ok: boolean; text: string },
  userId = annaId,
) => {
  const jobs: AgentJob[] = [];
  const tab = server.agent.join(userId, fileId, (job) => {
    if (job.type !== "job") return;
    jobs.push(job);
    queueMicrotask(() => server.agent.reply(tab, { type: "result", id: job.id, ...answer(job) }));
  });
  return { jobs, close: () => server.agent.leave(tab) };
};

describe("editing in the open tab over MCP", () => {
  it("says to open the document when no tab has it, with the link", async () => {
    const file = await document("Zu");
    expect(await call(client, "replace_text", { id: file.id, search: "a", replace: "b" })).toEqual({
      isError: true,
      text: `Das Dokument ist gerade in keinem Tab geöffnet. Bitte öffne es in Schreibzeug (${ORIGIN}/edit/${file.id}); dann rufe das Werkzeug noch einmal auf.`,
    });
  });

  it("hands the job to the tab and gives back its answer", async () => {
    const file = await document("Offen");
    const tab = openTab(file.id, () => ({ ok: true, text: "2-mal ersetzt." }));
    expect(await call(client, "replace_text", { id: file.id, search: "Alt", replace: "Neu" })).toEqual({
      isError: false,
      text: "2-mal ersetzt.",
    });
    expect(tab.jobs[0]?.command).toEqual({
      type: "replaceText",
      search: "Alt",
      replace: "Neu",
      matchCase: true,
    });

    await call(client, "insert_content", {
      id: file.id,
      markdown: "## Neu\n\n- **eins**",
      position: { after: 2 },
    });
    expect(tab.jobs[1]?.command).toEqual({
      type: "insertContent",
      position: { after: 2 },
      blocks: [
        { kind: "heading", level: 2, runs: [{ text: "Neu" }] },
        { kind: "bullet", level: 0, runs: [{ text: "eins", bold: true }] },
      ],
    });
    tab.close();
  });

  it("passes on the tab's refusal, and its absence once closed", async () => {
    const file = await document("Abgelehnt");
    const tab = openTab(file.id, () => ({
      ok: false,
      text: "Die Person hat das Bearbeiten durch Claude in diesem Dokument abgelehnt.",
    }));
    expect(await call(client, "set_cells", { id: file.id, range: "A1", values: [[1]] })).toMatchObject({
      isError: true,
    });
    tab.close();
    expect((await call(client, "outline", { id: file.id })).text).toContain("in keinem Tab geöffnet");
  });

  it("goes to the newest tab of the same person only", async () => {
    const file = await document("Zwei Tabs");
    const older = openTab(file.id, () => ({ ok: true, text: "alt" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = openTab(file.id, () => ({ ok: true, text: "neu" }));
    expect((await call(client, "outline", { id: file.id })).text).toBe("neu");
    expect(older.jobs).toEqual([]);
    older.close();
    newer.close();

    const ben = await server.signUp("Ben");
    const bens = await document("Bens", ben);
    const foreign = openTab(bens.id, () => ({ ok: true, text: "fremd" }), "someone-else");
    expect((await call(client, "outline", { id: bens.id })).text).toBe(
      "Die Datei oder der Ordner existiert nicht.",
    );
    foreign.close();
  });

  it("gives up on a tab that does not answer", async () => {
    const file = await document("Stumm");
    const tab = server.agent.join(annaId, file.id, () => {});
    expect(await call(client, "outline", { id: file.id })).toEqual({
      isError: true,
      text: "Der Tab hat nicht rechtzeitig geantwortet. Ob er den Auftrag ausgeführt hat, ist offen. Ruf zuerst outline auf, das wartet auf ihn, und sieh dann mit read_… nach; bis dahin zeigt das den alten Stand. Ein PDF läge im Ordner daneben. Wiederhole ihn nur, wenn die Änderung danach fehlt.",
    });
    server.agent.leave(tab);
  });

  it("takes a job back when its time is up, and passes on what the tab says to that", async () => {
    const file = await document("Unbeantwortet");
    const got: AgentRequest[] = [];
    const tab = server.agent.join(annaId, file.id, (request) => {
      got.push(request);
      if (request.type === "withdraw")
        server.agent.reply(tab, { type: "result", id: request.id, ok: false, text: "Nichts geändert." });
    });
    expect(await call(client, "replace_text", { id: file.id, search: "a", replace: "b" })).toEqual({
      isError: true,
      text: "Nichts geändert.",
    });
    expect(got.map(({ type }) => type)).toEqual(["job", "withdraw"]);
    expect(got[1]?.id).toBe(got[0]?.id);
    server.agent.leave(tab);
  });

  it("takes a job back once, also when the client stops waiting after the tab never answered", async () => {
    const file = await document("Verstummt");
    const got: string[] = [];
    const tab = server.agent.join(annaId, file.id, ({ type }) => got.push(type));
    const client = new AbortController();
    await server.agent.dispatch(annaId, file.id, { type: "outline" }, client.signal);
    client.abort();
    expect(got).toEqual(["job", "withdraw"]);
    server.agent.leave(tab);
  });

  it("takes nothing back once the tab has answered", async () => {
    const file = await document("Beantwortet");
    const got: string[] = [];
    const tab = server.agent.join(annaId, file.id, ({ type, id }) => {
      got.push(type);
      queueMicrotask(() => server.agent.reply(tab, { type: "result", id, ok: true, text: "fertig" }));
    });
    await call(client, "outline", { id: file.id });
    // Länger als Frist und Nachfrist im Test (harness.ts).
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    expect(got).toEqual(["job"]);
    server.agent.leave(tab);
  });

  it("says that the outcome is open when the tab goes while it has a job", async () => {
    const file = await document("Weg");
    const tab = server.agent.join(annaId, file.id, () => queueMicrotask(() => server.agent.leave(tab)));
    const { isError, text } = await call(client, "replace_text", { id: file.id, search: "a", replace: "b" });
    expect(isError).toBe(true);
    expect(text).toBe(
      "Der Tab mit dem Dokument ist nicht mehr verbunden. Ob er den Auftrag ausgeführt hat, ist offen. Meist verbindet er sich in höchstens einer halben Minute von selbst wieder. Ruf so lange outline auf, auch wenn es sagt, dass das Dokument nicht offen ist, oder die Änderung noch nicht zeigt: Ist der Tab zurück, wartet es auf den Auftrag; ein anderer offener Tab antwortet sofort und weiß nichts von ihm. Sieh erst danach mit read_… nach, vorher zeigt das den alten Stand. Ein PDF läge im Ordner daneben. Wiederhole ihn nur, wenn die Änderung danach fehlt.",
    );
  });

  it("lets a read-only token see the outline but no tool that edits", async () => {
    const reader = await connect(server, await tokenFor(server, anna, "read"));
    const names = (await reader.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain("outline");
    expect(names).not.toContain("replace_text");
    const file = await document("Lesen");
    const tab = openTab(file.id, () => ({ ok: true, text: "1. Hallo" }));
    expect((await call(reader, "outline", { id: file.id })).text).toBe("1. Hallo");
    tab.close();
  });
});
