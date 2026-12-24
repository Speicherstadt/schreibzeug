import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Ein Proxy vor der App, der die erste Antwort auf `path` verliert: Der Server hat sie schon gegeben, die
 * Verbindung schließt ohne ein Wort. Er hält Verbindungen offen wie jeder Proxy; Chromium sendet eine Anfrage auf
 * einer wiederverwendeten Verbindung dann von selbst noch einmal. `route.abort` zeigt das nicht.
 * `answers`: was der Server auf `path` geantwortet hat.
 */
export const startLossyProxy = async (target: string, path: string) => {
  const answers: number[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", target);
    const headers = { ...req.headers, host: url.host, ...(req.headers.origin ? { origin: url.origin } : {}) };
    const forwarded = httpRequest(url, { method: req.method, headers }, (reply) => {
      const chunks: Buffer[] = [];
      reply.on("data", (chunk: Buffer) => chunks.push(chunk));
      reply.on("end", () => {
        const status = reply.statusCode ?? 0;
        if (url.pathname.endsWith(path) && answers.push(status) === 1) {
          req.socket.destroy();
          return;
        }
        const { "transfer-encoding": _encoding, connection: _connection, ...kept } = reply.headers;
        res.writeHead(status, kept);
        res.end(Buffer.concat(chunks));
      });
    });
    forwarded.on("error", () => res.destroy());
    req.pipe(forwarded);
  });
  // Node schlösse eine ungenutzte Verbindung nach fünf Sekunden, und Chromium wiederholte dann nichts.
  server.keepAliveTimeout = 0;
  await new Promise<void>((done) => server.listen(0, "localhost", done));
  const { port } = server.address() as AddressInfo;
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://localhost:${port}`, answers, stop };
};
