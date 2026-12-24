import { z } from "zod";

/** Größer ist nichts, was ein Werkzeug annimmt (@modelcontextprotocol/server, 4 MiB). */
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

const messageSchema = z.object({
  method: z.string(),
  id: z.union([z.string(), z.number()]).optional(),
  params: z.object({ requestId: z.union([z.string(), z.number()]).optional() }).optional(),
});

/** Die Nachricht einer Anfrage, ohne sie dem MCP-Server wegzulesen; null, wenn es keine einzelne ist. */
export const messageOf = async (request: Request) => {
  const length = Number(request.headers.get("content-length") ?? Number.NaN);
  if (!(length <= MAX_MESSAGE_BYTES)) return null;
  const parsed = messageSchema.safeParse(
    await request
      .clone()
      .json()
      .catch(() => null),
  );
  return parsed.success ? parsed.data : null;
};

/**
 * Aufrufe, auf die noch jemand wartet. Clients vor Protokoll 2026-07-28 sagen mit
 * `notifications/cancelled` ab, in einer eigenen Anfrage (MCP 2025-11-25, basic/lifecycle, „Timeouts“);
 * der Server für den Aufruf kennt sie nicht, denn jede Anfrage bekommt einen eigenen. Die Nummer zählt
 * jeder Client für sich. Haben zwei mit demselben Schlüssel zugleich dieselbe, trifft die Absage den
 * späteren Aufruf; zurückgenommen wird nur, was der Tab noch nicht begonnen hat, und er sagt es.
 */
export const createCalls = () => {
  const running = new Map<string, AbortController>();
  const keyOf = (tokenId: string, id: string | number) => JSON.stringify([tokenId, id]);
  return {
    cancel: (tokenId: string, id: string | number) => running.get(keyOf(tokenId, id))?.abort(),
    /** Lässt `run` laufen; sein Signal endet, wenn der Client den Aufruf absagt. */
    track: async <T>(tokenId: string, id: string | number, run: (signal: AbortSignal) => Promise<T>) => {
      const key = keyOf(tokenId, id);
      const call = new AbortController();
      running.set(key, call);
      try {
        return await run(call.signal);
      } finally {
        if (running.get(key) === call) running.delete(key);
      }
    },
  };
};
