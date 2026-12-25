import type { CoreState, Store } from "@schreibzeug/editor-core";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useState, useSyncExternalStore } from "react";

const noStore = () => () => {};

const NONE: readonly string[] = [];

/** Was jemand mit getipptem Text tun kann, der nicht ins Dokument kam (left-out-text.tsx). */
export type LeftOut = {
  texts: readonly string[];
  discard: () => void;
  /** Fragt vor `go` nach, solange noch Text da ist. */
  before: (go: () => void) => () => void;
  /** Die offene Frage: weiter ohne den Text, oder bleiben. */
  asked: { go: () => void; stay: () => void } | null;
};

/** Jeder Editor hat seinen eigenen Zustand; geändert wird nur der gemeinsame Teil. */
export type LeftOutStore = Pick<Store<CoreState>, "get" | "subscribe"> & {
  set: (update: <S extends CoreState>(state: S) => S) => void;
};

/** Ist die Sitzung zu Ende, führt der Weg zur Anmeldung (use-stay-while-waiting.ts). */
const isBlocked = ({ next }: { next: { pathname: string } }) => next.pathname !== "/login";

/** Solange der Text nur noch im Hinweis steht, verwirft ihn nichts ohne Rückfrage, auch nicht „Zurück“. */
export const useLeftOutText = (store: LeftOutStore | null): LeftOut => {
  const texts = useSyncExternalStore(
    store?.subscribe ?? noStore,
    () => store?.get().document.textLeftOut ?? NONE,
  );
  const [waiting, setWaiting] = useState<{ go: () => void } | null>(null);
  const discard = useCallback(
    () => store?.set((state) => ({ ...state, document: { ...state.document, textLeftOut: NONE } })),
    [store],
  );
  const blocker = useBlocker({
    shouldBlockFn: isBlocked,
    disabled: texts.length === 0,
    // Vor dem Schließen des Tabs warnt save-status.tsx.
    enableBeforeUnload: false,
    withResolver: true,
  });
  const go = blocker.status === "blocked" ? blocker.proceed : waiting?.go;
  return {
    texts,
    discard,
    before: (next) => () => (texts.length > 0 ? setWaiting({ go: next }) : next()),
    asked: go
      ? {
          go: () => {
            setWaiting(null);
            go();
            discard();
          },
          stay: () => {
            setWaiting(null);
            blocker.reset?.();
          },
        }
      : null,
  };
};
