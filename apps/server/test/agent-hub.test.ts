import type { AgentRequest } from "@schreibzeug/files-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAgentHub } from "../src/agent/hub";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// docs/mcp.md, „The hub“: Wer schon begonnen hat, bekommt nach den zwei Minuten noch fünf Sekunden.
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
