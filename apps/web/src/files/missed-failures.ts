import { createStore } from "@schreibzeug/editor-core";
import { useSyncExternalStore } from "react";
import { lastPerson } from "../lib/last-person";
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

/** Was wartet, ohne es herauszunehmen. */
export const missedOf = (userId: string): Notice[] =>
  missed
    .get()
    .filter((each) => each.userId === userId)
    .map(({ notice }) => notice);

/** Nimmt alles heraus; was jemand anderem gehört, ist damit weg. */
export const takeMissed = (userId: string): Notice[] => {
  const own = missedOf(userId);
  missed.set(() => []);
  return own;
};

export const useHasMissed = (): boolean =>
  useSyncExternalStore(missed.subscribe, () => missed.get().length > 0);

/** Was die Person noch nicht gelesen hat, die zuletzt angemeldet war. */
export const unreadFailures = (): Notice[] => {
  const userId = lastPerson.get();
  return userId === null ? [] : missedOf(userId);
};
/** Zeichnet neu, sobald etwas dazukommt. */
export const useUnreadFailures = (): Notice[] => {
  useSyncExternalStore(missed.subscribe, missed.get);
  useSyncExternalStore(lastPerson.subscribe, lastPerson.get);
  return unreadFailures();
};
export const forgetUnread = (): void => {
  const userId = lastPerson.get();
  if (userId !== null) takeMissed(userId);
};
