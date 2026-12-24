import { type CoreState, type Store, waitFor } from "@schreibzeug/editor-core";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useSyncExternalStore } from "react";

const noStore = () => () => {};

/**
 * Wer geht, während die Bilder eines Einfügens unterwegs sind, verlöre alles Eingefügte: Es steht erst
 * danach im Dokument. Deshalb wartet das Verlassen, auch das über die Zurück-Taste des Browsers, und
 * speichert dann. Scheitert das, bleibt der Editor offen und sagt es; beim nächsten Mal geht es weiter.
 */
export const useStayWhilePasting = (
  store: Pick<Store<CoreState>, "get" | "subscribe"> | null,
  save: () => Promise<boolean>,
): void => {
  const pasting = useSyncExternalStore(
    store?.subscribe ?? noStore,
    () => store?.get().document.pasting ?? false,
  );
  const shouldBlockFn = useCallback(
    async ({ next }: { next: { pathname: string } }) => {
      // Ist die Sitzung zu Ende, ließe sich auch nichts mehr speichern.
      if (!store || next.pathname === "/login") return false;
      await waitFor(store, (state) => !state.document.pasting);
      return !(await save());
    },
    [store, save],
  );
  // Vor dem Schließen des Tabs warnt save-status.tsx.
  useBlocker({ shouldBlockFn, disabled: !pasting, enableBeforeUnload: false });
};
