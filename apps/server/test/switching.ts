import type { Hub } from "../src/collab/hub";
import { admitWaiting, receive, type Session, type Step } from "../src/collab/session";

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

/** Dasselbe für einen Schritt ohne Hub; was dabei gesendet wird, zählt zum selben Schritt. */
export const switchAll = (step: Step, now: number): Step => {
  const switched = mustSwitch(step.session).reduce(({ session, out }, id) => {
    const next = receive(session, id, SWITCHED, now);
    return { session: next.session, out: [...out, ...next.out] };
  }, step);
  const admitted = admitWaiting(switched.session, now);
  return admitted ? { session: admitted.session, out: [...switched.out, ...admitted.out] } : switched;
};
