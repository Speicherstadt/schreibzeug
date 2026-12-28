import type { AgentRequest } from "@schreibzeug/files-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAgentHub } from "../src/agent/hub";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// docs/internals/mcp-internals.md, „The hub“: Wer schon begonnen hat, bekommt nach den zwei Minuten noch fünf Sekunden.
it("passes on the answer of a tab that had begun and finishes within the grace period", async () => {
  const hub = createAgentHub();
  const got: AgentRequest[] = [];
  const tab = hub.join("anna", "datei", (request) => got.push(request));
  const answer = hub.dispatch("anna", "datei", { type: "outline" });
  await vi.advanceTimersByTimeAsync(124_000);
  expect(got.map(({ type }) => type)).toEqual(["job", "withdraw"]);
  hub.reply(tab, { type: "result", id: got[0]?.id ?? "", ok: true, text: "fertig" });
  expect(await answer).toMatchObject({ ok: true, value: "fertig" });
});

// Ein Tab, in dem die Person schon zugestimmt hat, begänne den Auftrag, bevor das Zurücknehmen ankommt.
it("does not send a job to the tab when the client is already gone", async () => {
  const hub = createAgentHub();
  const got: AgentRequest[] = [];
  hub.join("anna", "datei", (request) => got.push(request));
  const answer = hub.dispatch("anna", "datei", { type: "exportPdf", pdfa: false }, AbortSignal.abort());
  await vi.runAllTimersAsync();
  expect(got).toEqual([]);
  expect(await answer).toMatchObject({ ok: false });
});

// Bis der abgerissene Tab zurück ist, geht outline an den anderen; der weiß nichts von dem Auftrag und wartet nicht (#424).
it("says that another open tab does not wait for the job of a tab that lost its connection", async () => {
  const hub = createAgentHub();
  const other: AgentRequest[] = [];
  hub.join("anna", "datei", (request) => other.push(request));
  await vi.advanceTimersByTimeAsync(1);
  const tab = hub.join("anna", "datei", () => {});
  const job = hub.dispatch("anna", "datei", { type: "exportPdf", pdfa: false });
  hub.leave(tab);
  void hub.dispatch("anna", "datei", { type: "outline" });
  expect(other).toMatchObject([{ type: "job", command: { type: "outline" } }]);
  expect(await job).toMatchObject({
    ok: false,
    error: { message: expect.stringMatching(/noch nicht zeigt.*anderer offener Tab antwortet sofort/) },
  });
});
