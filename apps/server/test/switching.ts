import type { Hub } from "../src/collab/hub";
import type { Session } from "../src/collab/session";

/** Was eine Engine sagt, wenn sie umgestellt hat und nichts zurücknimmt (sdkjs apiBase.js _unlockDocument). */
export const SWITCHED = { type: "unLockDocument", isSave: false, unlock: true };

/** Wer noch umstellen muss, bevor alle weiterarbeiten (src/collab/joining.ts). */
export const mustSwitch = ({ waitingFor, overdue }: Session): string[] => [
  ...(waitingFor === null ? [] : [waitingFor]),
  ...overdue.map(({ connectionId }) => connectionId),
];

/**
 * Lässt nach einer Anmeldung alle umstellen, die das müssen, wie es ihre Engines gleich tun: für Tests,
 * in denen es nicht um das Warten geht (das prüft collab-join.test.ts).
 */
export const letIn = (hub: Pick<Hub, "message" | "session">, fileId: string) => {
  const session = hub.session(fileId);
  for (const id of session ? mustSwitch(session) : []) hub.message(id, SWITCHED);
};
