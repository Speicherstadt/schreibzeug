import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Brand } from "./account/brand";
import { useAccount } from "./account/context";
import { failureHere, messageOf } from "./api/client";
import { m } from "./paraglide/messages";
import { Button } from "./ui/button";
import { usePageTitle } from "./ui/document-title";

const reasonFor = (error: unknown) => messageOf(failureHere(error, m.page_failure_broken()));

/**
 * Statt einer Seite, die sich nicht öffnen lässt (router.tsx `defaultErrorComponent`): warum, und ein Knopf für den
 * nächsten Versuch. Kommt das Netz zurück, versucht sie es von selbst.
 */
export const PageFailure = ({ error }: Pick<ErrorComponentProps, "error">) => {
  usePageTitle(m.page_failure_title());
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = useAccount();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(() => ({ reason: reasonFor(error), tries: 1 }));
  const retry = useCallback(async () => {
    setBusy(true);
    try {
      // Danach fragt jede Seite zuerst (router.tsx). Der Router begänne sofort von vorn und nähme den Fokus vom Knopf,
      // auch wenn wieder nichts kommt.
      await queryClient.fetchQuery(session);
      await router.invalidate();
    } catch (next) {
      setFailure(({ tries }) => ({ reason: reasonFor(next), tries: tries + 1 }));
    }
    setBusy(false);
  }, [queryClient, session, router]);
  useEffect(() => onlineManager.subscribe((isOnline) => void (isOnline && retry())), [retry]);
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col items-start gap-6">
        <Brand />
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{m.page_failure_title()}</h1>
          {/* Neu mit jedem Versuch: Derselbe Grund käme sonst beim Screenreader nicht noch einmal an. */}
          <p key={failure.tries} role="alert" className="m-0 text-sm text-[var(--danger)]">
            {failure.reason}
          </p>
        </div>
        <Button variant="primary" busy={busy} onClick={() => void retry()}>
          {m.page_failure_again()}
        </Button>
      </div>
    </main>
  );
};
