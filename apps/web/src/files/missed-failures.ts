import { createStore } from "@schreibzeug/editor-core";
import { useEffect, useSyncExternalStore } from "react";
import type { Notice } from "./table-notice";

/** `userId`: wer es auslöste. Meldet sich danach jemand anderes an, erfährt diese Person es nicht. */
type Missed = { userId: string; notice: Notice };

/** Was scheiterte, nachdem seine Liste verlassen war, das Älteste zuerst. */
const missed = createStore<readonly Missed[]>([]);

export const keepMissed = (userId: string, notice: Notice): void =>
  missed.set((all) => [...all, { userId, notice }]);

/** Nimmt das Älteste heraus; was jemand anderem gehört, ist damit weg. */
export const takeMissed = (userId: string): Notice | undefined => {
  const [first, ...rest] = missed.get().filter((each) => each.userId === userId);
  missed.set(() => rest);
  return first?.notice;
};

/**
 * Die offene Liste meldet, was nach dem Verlassen einer anderen scheiterte, oder die nächste, wenn gerade keine offen
 * ist, etwa im Editor. Eins nach dem anderen: Solange dort schon ein Fehler steht (`isFree`), wartet der nächste.
 */
export const useMissedFailures = (userId: string, isFree: boolean, report: (notice: Notice) => void) => {
  const isWaiting = useSyncExternalStore(missed.subscribe, () => missed.get().length > 0);
  useEffect(() => {
    if (!isWaiting || !isFree) return;
    const notice = takeMissed(userId);
    if (notice) report(notice);
  });
};
