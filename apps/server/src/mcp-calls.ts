import type { CallId } from "@schreibzeug/mcp";

/**
 * Aufrufe von Clients vor Protokoll 2026-07-28, auf die noch jemand wartet, je Zugangsschlüssel
 * (packages/mcp `Calls`). So ein Client sagt mit `notifications/cancelled` ab, wenn seine Frist um ist (MCP 2025-11-25,
 * basic/lifecycle, „Timeouts“). Die Nummern zählt jeder Client für sich: Haben zwei solche mit
 * demselben Schlüssel zugleich dieselbe, gilt die Absage für beide. Zurückgenommen wird nur, was der Tab noch
 * nicht begonnen hat, und dessen Assistent hört das.
 */
export const createCalls = () => {
  const running = new Set<{ tokenId: string; id: CallId; call: AbortController }>();
  return {
    cancel: (tokenId: string, id: CallId) => {
      for (const entry of running) if (entry.tokenId === tokenId && entry.id === id) entry.call.abort();
    },
    track: async <T>(tokenId: string, id: CallId, run: (cancelled: AbortSignal) => Promise<T>) => {
      const entry = { tokenId, id, call: new AbortController() };
      running.add(entry);
      try {
        return await run(entry.call.signal);
      } finally {
        running.delete(entry);
      }
    },
    /** Wie viele gerade laufen; für Tests. */
    count: () => running.size,
  };
};
