import { createStore } from "@schreibzeug/editor-core";
import { useSyncExternalStore } from "react";
import type { Notice } from "./table-notice";

/** `userId`: wer es auslöste. Meldet sich danach jemand anderes an, erfährt diese Person es nicht. */
type Missed = { userId: string; notice: Notice };

/**
 * Was scheiterte, nachdem seine Liste verlassen war, das Älteste zuerst. Die offene Liste meldet es
 * (table-messages.tsx), oder die nächste, wenn gerade keine offen ist, etwa im Editor.
 */
const missed = createStore<readonly Missed[]>([]);

export const keepMissed = (userId: string, notice: Notice): void =>
  missed.set((all) => [...all, { userId, notice }]);

/** Nimmt alles heraus; was jemand anderem gehört, ist damit weg. */
export const takeMissed = (userId: string): Notice[] => {
  const own = missed.get().filter((each) => each.userId === userId);
  missed.set(() => []);
  return own.map(({ notice }) => notice);
};

export const useHasMissed = (): boolean =>
  useSyncExternalStore(missed.subscribe, () => missed.get().length > 0);
