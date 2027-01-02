import { onlineManager } from "@tanstack/react-query";
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Brand } from "./account/brand";
import { failureHere, messageOf } from "./api/client";
import { m } from "./paraglide/messages";
import { Button } from "./ui/button";
import { usePageTitle } from "./ui/document-title";

/**
 * Statt einer Seite, die sich nicht öffnen lässt (router.tsx `defaultErrorComponent`): warum, und ein Knopf für den
 * nächsten Versuch. Kommt das Netz zurück, versucht sie es von selbst.
 */
export const PageFailure = ({ error }: Pick<ErrorComponentProps, "error">) => {
  usePageTitle(m.page_failure_title());
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const reason = useMemo(() => messageOf(failureHere(error, m.page_failure_broken())), [error]);
  const retry = useCallback(async () => {
    setBusy(true);
    await router.invalidate();
    setBusy(false);
  }, [router]);
  useEffect(() => onlineManager.subscribe((isOnline) => void (isOnline && retry())), [retry]);
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col items-start gap-6">
        <Brand />
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{m.page_failure_title()}</h1>
          <p role="alert" className="m-0 text-sm text-[var(--danger)]">
            {reason}
          </p>
        </div>
        <Button variant="primary" busy={busy} onClick={() => void retry()}>
          {m.page_failure_again()}
        </Button>
      </div>
    </main>
  );
};
