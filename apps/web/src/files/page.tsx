import type { ReactNode } from "react";
import { isLost } from "../api/client";
import { usePageTitle } from "../ui/document-title";
import { useNotLoaded } from "../ui/not-loaded";
import { type Listed, staleText } from "../ui/stale-list";
import { usePageStatus } from "./page-status";

/**
 * The title row of a file page, with its actions on the right; as high with buttons as without. The
 * tab has the same title.
 */
export const PageHeader = ({ title, children }: { title: string; children?: ReactNode }) => {
  usePageTitle(title);
  return (
    <header className="flex min-h-9 flex-wrap items-center justify-between gap-3">
      <h1 className="m-0 truncate text-xl font-semibold tracking-tight">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
};

/**
 * Warum eine Liste nicht lädt, und bis dahin `loading`. Steht sie von vorhin noch da und ist nur der Server weg, ist es
 * ein Hinweis: Was jemand hier auslöste und nicht ging, meldet sich selbst. Angesagt wird er in der Zeile des Rahmens
 * (page-status.tsx). `of` wie in `useNotLoaded`.
 */
export const ListFailure = ({ query, loading, of }: { query: Listed; loading?: string; of?: string }) => {
  const stale = !query.error || isLost(query.error) ? staleText(query) : null;
  const reason = useNotLoaded(query, undefined, of);
  usePageStatus(stale ?? "");
  if (stale) return <p className="m-0 text-sm text-[var(--muted-foreground)]">{stale}</p>;
  // Mit `key` eine neue Zeile, wie in ui/not-loaded.tsx.
  if (reason)
    return (
      <PageMessage key="reason" tone="error">
        {reason}
      </PageMessage>
    );
  return loading && query.data === undefined ? <PageMessage>{loading}</PageMessage> : null;
};

/**
 * What stands in place of a list. A failure is an alert; that it loads or is empty the frame's own line
 * says (page-status.tsx).
 */
export const PageMessage = ({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "error";
}) => (
  <p
    role={tone === "error" ? "alert" : undefined}
    className={`m-0 py-16 text-center text-sm ${tone === "error" ? "text-[var(--danger)]" : "text-[var(--muted-foreground)]"}`}
  >
    {children}
  </p>
);
