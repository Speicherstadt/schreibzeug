import type { Hub } from "./collab/hub";

/**
 * Wie lange der Server auf das Speichern der offenen Editoren wartet: weniger als die 10 Sekunden,
 * nach denen Docker und Podman den Prozess hart beenden (`docker stop`, `--time`).
 */
export const SAVE_GRACE_MS = 5_000;

/** Wie lange danach laufende Anfragen Zeit haben, auch die Antwort auf das letzte Speichern. */
const DRAIN_MS = 2_000;

const POLL_MS = 50;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Erfüllt beim ersten SIGINT oder SIGTERM. Am Anfang des Starts aufgerufen: Als erster Prozess im
 * Container überginge der Server ein Signal, für das er noch nichts angemeldet hat. Jedes weitere ändert nichts: Ein Strg+C im Terminal kommt
 * oft doppelt an (direkt und über den aufrufenden Prozess), und das Herunterfahren ist ohnehin begrenzt.
 */
export const stopSignal = (): Promise<void> =>
  new Promise((resolve) => {
    process.on("SIGINT", () => resolve());
    process.on("SIGTERM", () => resolve());
  });

const waitForSaves = async (
  hub: Pick<Hub, "announceClosing" | "awaitsSave">,
  until: number,
): Promise<void> => {
  hub.announceClosing();
  while (hub.awaitsSave() && Date.now() < until) {
    await sleep(POLL_MS);
    hub.announceClosing(); // auch wer sich inzwischen verbunden hat
  }
};

type Shutdown = {
  server: { stop: (closeActiveConnections?: boolean) => Promise<void> };
  hub: Pick<Hub, "announceClosing" | "awaitsSave" | "closeAll">;
  /** Trennt die übrigen WebSockets des Servers. */
  closeOthers?: () => void;
  graceMs?: number;
};

/**
 * Fährt den Server herunter: Die offenen Editoren speichern (`schreibzeug:closing`), höchstens
 * `graceMs` lang, dann schließen die Verbindungen. Bis dahin nimmt der Server Anfragen an, denn ein
 * Speichern ist eine. Erst danach kommt `stop()`: Es lehnt neue Anfragen sofort ab und kehrte mit
 * offenen WebSockets nie zurück (gemessen mit Bun 1.4.5).
 */
export const shutDown = async ({ server, hub, closeOthers, graceMs = SAVE_GRACE_MS }: Shutdown) => {
  await waitForSaves(hub, Date.now() + graceMs);
  hub.closeAll();
  closeOthers?.();
  await Promise.race([server.stop(), sleep(DRAIN_MS)]);
  await server.stop(true);
};
