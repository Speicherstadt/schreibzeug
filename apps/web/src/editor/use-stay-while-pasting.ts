import { type CoreState, type Store, waitFor } from "@schreibzeug/editor-core";
import { useBlocker, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const noStore = () => () => {};

type Target = { action: string; next: { pathname: string; search: unknown } };

/**
 * Wer geht, während die Bilder eines Einfügens unterwegs sind, verlöre alles Eingefügte: Es steht erst
 * danach im Dokument. Deshalb wartet das Verlassen, auch das über die Zurück-Taste des Browsers, und
 * speichert dann. Scheitert das, bleibt der Editor offen und sagt es; beim nächsten Mal geht es weiter.
 * Ist die Engine ausgefallen, gibt es nichts mehr zu speichern und nichts abzuwarten.
 *
 * Aufgehalten wird sofort, nicht erst nach dem Warten: Bis dahin stünde schon die andere Adresse da, und
 * jedes weitere Zurück verschöbe sie (@tanstack/history `onPushPopEvent`). Ergibt, ob gerade jemand
 * darauf wartet, zu gehen.
 */
export const useStayWhilePasting = (
  store: Pick<Store<CoreState>, "get" | "subscribe"> | null,
  save: () => Promise<boolean>,
): boolean => {
  const pasting = useSyncExternalStore(
    store?.subscribe ?? noStore,
    () => store?.get().document.pasting ?? false,
  );
  const { history } = useRouter();
  const navigate = useNavigate();
  const [isLeaving, setIsLeaving] = useState(false);
  const isWaiting = useRef(false);
  // Der Editor, der offen ist; null, sobald er zu ist.
  const open = useRef<typeof store>(null);
  useEffect(() => {
    open.current = store;
    return () => {
      open.current = null;
    };
  }, [store]);

  const leave = useCallback(
    async ({ action, next }: Target) => {
      if (!store || isWaiting.current) return;
      isWaiting.current = true;
      setIsLeaving(true);
      await waitFor(store, ({ document }) => !document.pasting || document.failed);
      const isDone = open.current === store && (store.get().document.failed || (await save()));
      isWaiting.current = false;
      setIsLeaving(false);
      if (!isDone || open.current !== store) return;
      if (action === "BACK") history.back({ ignoreBlocker: true });
      else await navigate({ to: next.pathname, search: next.search as never, ignoreBlocker: true });
    },
    [store, save, history, navigate],
  );
  const shouldBlockFn = useCallback(
    (target: Target) => {
      // Ist die Sitzung zu Ende oder die Engine ausgefallen, ließe sich auch nichts mehr speichern.
      if (target.next.pathname === "/login" || store?.get().document.failed) return false;
      void leave(target);
      return true;
    },
    [store, leave],
  );
  // Vor dem Schließen des Tabs warnt save-status.tsx.
  useBlocker({ shouldBlockFn, disabled: !(pasting || isLeaving), enableBeforeUnload: false });
  return isLeaving;
};
