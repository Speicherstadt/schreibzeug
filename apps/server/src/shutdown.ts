import type { Hub } from "./collab/hub";

/**
 * Wie lange der Server auf das Speichern der offenen Editoren wartet. Mit `DRAIN_MS` bleibt es unter den
 * 10 Sekunden, nach denen Docker und Podman den Prozess hart beenden (`docker stop`, `--time`).
 */
const SAVE_GRACE_MS = 5_000;

/**
 * Wie lange danach laufende Anfragen mindestens Zeit haben, auch ein Speichern, das gerade noch hochlädt. Endet
 * das Warten früher, bekommen sie den Rest der Frist: Ein Hochladen ohne Sitzung (eine Notiz) sieht der Hub nicht.
 */
const DRAIN_MS = 2_000;

const POLL_MS = 50;

/**
 * Erfüllt beim ersten SIGINT oder SIGTERM; jedes weitere ändert nichts, das Herunterfahren ist ohnehin begrenzt.
 * Gleich zu Beginn des Starts aufrufen: Ein Signal ohne Handler überhört der erste Prozess eines Containers.
 */
export const stopSignal = (): Promise<void> =>
  new Promise((resolve) => {
    process.on("SIGINT", () => resolve());
    process.on("SIGTERM", () => resolve());
  });

/** Wartet, solange `isPending` gilt, höchstens bis `end` (`performance.now()`). */
const waitWhile = async (isPending: () => boolean, end: number): Promise<void> => {
  while (isPending() && performance.now() < end) await Bun.sleep(POLL_MS);
};

type Shutdown = {
  server: Pick<Bun.Server<unknown>, "stop" | "pendingRequests">;
  hub: Pick<Hub, "announceClosing" | "awaitsSave" | "letGo">;
};

/**
 * Fährt den Server herunter: Die offenen Editoren speichern, solange nimmt er Anfragen an, denn ein
 * Speichern ist eine. Erst dann kommt `stop()`: Es lehnt neue sofort ab. Darauf warten geht nicht, mit einem
 * offenen WebSocket kehrt es nie zurück (gemessen mit Bun 1.4.5); `stop(true)` schließt auch die, mit 1001.
 */
export const shutDown = async ({ server, hub }: Shutdown): Promise<void> => {
  const end = performance.now() + SAVE_GRACE_MS;
  hub.announceClosing();
  await waitWhile(hub.awaitsSave, end);
  void server.stop();
  await waitWhile(() => server.pendingRequests > 0, Math.max(end, performance.now() + DRAIN_MS));
  hub.letGo();
  await server.stop(true);
};
