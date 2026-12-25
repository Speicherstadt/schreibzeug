import { type LockedTextApi, watchTarget } from "./locked-text";

/**
 * Tasten wie Enter, die das Relay ablehnt, weil jemand anderes die Sperre schneller hatte. Die Engine nimmt sie
 * zurück (word/Editor/CollaborativeEditing.js OnCallback_AskLock); hier kommen sie wieder (held-input.ts).
 */

/** So oft kommt eine Taste wieder; sonst liefe sie im Kreis, etwa wenn die andere Person hängt. */
const MAX_REFUSALS = 10;

/** `isDue`: Die Taste kommt nur wieder, wenn die Engine sie zurückgenommen hat und sie noch dasselbe träfe. */
export type RefusedKey = { type: "key"; event: KeyboardEvent; isDue: () => boolean };

export const createRefusedKeys = (api: LockedTextApi, retry: (key: RefusedKey) => void) => {
  const state = { pressed: null as KeyboardEvent | null, refusals: 0, isSameTarget: () => true };
  return {
    /** Diese Taste bekommt jetzt die Engine; `isNew`: Die Person hat sie gerade gedrückt, oder sie war noch nicht dran. */
    pressing: (event: KeyboardEvent, isNew: boolean) => {
      if (isNew) state.refusals = 0;
      state.pressed = event;
      state.isSameTarget = watchTarget(api, event);
      // Fragt die Engine das Relay, dann sofort; danach fragt etwas anderes, etwa ein Knopf.
      setTimeout(() => {
        if (state.pressed === event) state.pressed = null;
      });
    },
    asking: () => state.pressed,
    onRefuse: (event: KeyboardEvent, isUndone: () => boolean) => {
      const { isSameTarget } = state;
      state.refusals += 1;
      if (state.refusals <= MAX_REFUSALS)
        retry({ type: "key", event, isDue: () => isUndone() && isSameTarget() });
    },
  };
};
