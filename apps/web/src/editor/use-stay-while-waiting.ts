import { type CoreState, type Store, waitFor } from "@schreibzeug/editor-core";
import { useBlocker, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const noStore = () => () => {};

type Target = { action: string; next: { pathname: string; search: unknown } };

/** Eingefügtes oder Getipptes ist noch nicht im Dokument (editor-core `pasting`, `textWaiting`). */
const isWaitingIn = ({ document }: CoreState) => document.pasting || document.textWaiting;

/**
 * Wer geht, während die Bilder eines Einfügens unterwegs sind oder Getipptes auf einen Absatz wartet,
 * verlöre es: Es steht erst danach im Dokument. Deshalb wartet das Verlassen, auch das über die Zurück-Taste des Browsers, und
 * speichert dann. Scheitert das, bleibt der Editor offen und sagt es; beim nächsten Mal geht es weiter.
 * Ist die Engine ausgefallen, gibt es nichts mehr zu speichern und nichts abzuwarten.
 *
 * Aufgehalten wird sofort, nicht erst nach dem Warten: Bis dahin stünde schon die andere Adresse da, und
 * jedes weitere Zurück verschöbe sie (@tanstack/history `onPushPopEvent`). Ergibt, ob gerade jemand
 * darauf wartet, zu gehen.
 */
export const useStayWhileWaiting = (
  store: Pick<Store<CoreState>, "get" | "subscribe"> | null,
  save: () => Promise<boolean>,
): boolean => {
  const isPending = useSyncExternalStore(store?.subscribe ?? noStore, () =>
    store ? isWaitingIn(store.get()) : false,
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
      const { textLeftOut } = store.get().document;
      await waitFor(store, (state) => !isWaitingIn(state) || state.document.failed);
      // Kam Getipptes nicht mehr ins Dokument, steht es nur noch hier: Dann bleibt der Editor offen.
      const isLost = store.get().document.textLeftOut !== textLeftOut;
      const isDone = open.current === store && !isLost && (store.get().document.failed || (await save()));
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
  useBlocker({ shouldBlockFn, disabled: !(isPending || isLeaving), enableBeforeUnload: false });
  return isLeaving;
};
