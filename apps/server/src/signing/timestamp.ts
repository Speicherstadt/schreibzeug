import type { Timestamp } from "@schreibzeug/pdf-sign";
import { readTimestampReply, timestampQuery } from "@schreibzeug/pdf-sign/timestamp";
import { readAtMost } from "../files/import";

/** So lange wartet eine Person höchstens auf den Zeitstempeldienst, bevor sie es noch einmal versuchen kann. */
const TIMEOUT_MS = 10_000;

/** Ein Token mit seinen Zertifikaten hat wenige Kilobyte; mehr passt auch nicht in den Platz der Signatur. */
const MAX_REPLY_BYTES = 64 * 1024;

type TimestampOptions = {
  /** SCHREIBZEUG_TSA_URL; kann einen Schlüssel enthalten und steht deshalb nie im Protokoll. */
  url: string;
  timeoutMs?: number;
  log: (message: string) => void;
};

/**
 * Holt Zeitstempel über HTTP (RFC 3161, 3.4) und prüft sie (pdf-sign timestamp.ts). null, wenn der
 * Dienst nicht erreichbar ist oder nicht antwortet, wie er soll; den Grund nennt das Protokoll.
 * Umleitungen folgt er nicht: Gefragt wird nur, wer in der Konfiguration steht.
 */
export const createTimestamp =
  ({ url, timeoutMs = TIMEOUT_MS, log }: TimestampOptions): Timestamp =>
  async (signature) => {
    const failed = (reason: string) => {
      log(`[signing] No timestamp from the service (${reason}); the signature was not recorded.`);
      return null;
    };
    const { der, nonce } = timestampQuery(signature);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/timestamp-query", accept: "application/timestamp-reply" },
        body: der as Uint8Array<ArrayBuffer>,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return failed(`status ${response.status}`);
      }
      const bytes = await readAtMost(response.body, MAX_REPLY_BYTES);
      if (!bytes) return failed("too large");
      const reply = readTimestampReply(bytes, signature, nonce);
      return reply.ok ? reply.value : failed(reply.reason);
    } catch (error) {
      // Verbindung, Name, TLS, Frist. Nur Code oder Art des Fehlers: Seine Meldung kann die Adresse nennen.
      const { code, name } = error as { code?: unknown; name?: unknown };
      return failed(String(typeof code === "string" ? code : name));
    }
  };
