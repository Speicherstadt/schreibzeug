import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Brand } from "./account/brand";
import { useAccount } from "./account/context";
import { failureHere, isUnanswered, messageOf } from "./api/client";
import { m } from "./paraglide/messages";
import { Button, TOUCH_SIZE } from "./ui/button";
import { usePageTitle } from "./ui/document-title";

/** So lange steht mindestens da, dass der Versuch läuft: Ohne Netz scheitert er sofort, und niemand sähe ihn. */
const TRYING_MS = 400;

/** Ob die Seite im Rahmen mit der Navigation steht (shell.tsx). Der hat schon ein `main` und die Marke. */
export const InShell = createContext(false);

const isOffline = () => !onlineManager.isOnline();
const onNetworkChange = (changed: () => void) => onlineManager.subscribe(changed);

const reasonFor = (error: unknown) => messageOf(failureHere(error, m.page_failure_broken()));

/** Warum sich eine Seite nicht öffnet, obwohl der Server antwortet (`isBroken`). */
const brokenReason = (error: unknown) =>
  isUnanswered(error) ? m.page_failure_incomplete() : reasonFor(error);

/**
 * Fragt zuerst den Server und geht erst weiter, wenn er antwortet: Der Router begänne sonst sofort von vorn und nähme den
 * Fokus vom Knopf, und neu geladen stünde ohne Netz nur noch die Fehlerseite des Browsers da.
 */
const useRetry = (error: unknown) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = useAccount();
  // Scheiterte nicht die Frage, wer angemeldet ist, fehlt ein Teil der App, etwa nach einem Update, oder sie hat einen
  // Fehler. Ist die Antwort schon bekannt, hält auch eine gescheiterte neue Frage keine Seite auf (router.tsx).
  const [isBroken] = useState(() => {
    const asked = queryClient.getQueryState(session.queryKey);
    return asked?.data !== undefined || asked?.status !== "error";
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(() => ({
    reason: isBroken ? brokenReason(error) : reasonFor(error),
    tries: 1,
  }));
  const retry = useCallback(async () => {
    setBusy(true);
    const shown = new Promise((resolve) => setTimeout(resolve, TRYING_MS));
    try {
      await queryClient.fetchQuery({ ...session, staleTime: 0 });
      // Einen Teil, der einmal nicht kam, lädt React nicht noch einmal (`lazy`).
      if (isBroken) window.location.reload();
      else await router.invalidate();
    } catch (next) {
      await shown;
      setFailure(({ tries }) => ({ reason: reasonFor(next), tries: tries + 1 }));
    }
    setBusy(false);
  }, [queryClient, session, router, isBroken]);
  return { failure, busy, retry, isBroken };
};

/** Im Rahmen nur der Inhalt, sonst eine eigene Seite. */
const Frame = ({ children }: { children: ReactNode }) => {
  const isInShell = useContext(InShell);
  const content = <div className="flex w-full max-w-sm flex-col items-start gap-6">{children}</div>;
  return isInShell ? (
    content
  ) : (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        {content}
      </div>
    </main>
  );
};

/**
 * Statt einer Seite, die sich nicht öffnen lässt (router.tsx `defaultErrorComponent`): warum, und ein Knopf für den
 * nächsten Versuch. Lag es am Netz, versucht sie es von selbst, sobald es zurück ist.
 */
export const PageFailure = ({ error }: Pick<ErrorComponentProps, "error">) => {
  usePageTitle(m.page_failure_title());
  const { failure, busy, retry, isBroken } = useRetry(error);
  const waitsForNetwork = useSyncExternalStore(onNetworkChange, isOffline) && !isBroken;
  useEffect(
    () => onlineManager.subscribe((isOnline) => void (isOnline && !isBroken && retry())),
    [retry, isBroken],
  );
  return (
    <Frame>
      <div className="flex flex-col gap-1 text-sm">
        <h1 className="m-0 text-xl font-semibold">{m.page_failure_title()}</h1>
        {/* Neu mit jedem Versuch: Derselbe Grund käme sonst beim Screenreader nicht noch einmal an. */}
        <p key={failure.tries} role="alert" className="m-0 text-[var(--danger)]">
          {failure.reason}
        </p>
        {waitsForNetwork && (
          <p className="m-0 text-[var(--muted-foreground)]">{m.page_failure_waits_for_network()}</p>
        )}
      </div>
      <Button variant="primary" className={TOUCH_SIZE} busy={busy} onClick={() => void retry()}>
        {busy ? m.page_failure_trying() : isBroken ? m.page_failure_reload() : m.page_failure_again()}
      </Button>
      <p role="status" className="sr-only">
        {busy && m.page_failure_trying()}
      </p>
    </Frame>
  );
};
