import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { whyNotLoaded } from "../ui/not-loaded";

/** The title row of a file page, with its actions on the right; as high with buttons as without. */
export const PageHeader = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className="flex min-h-9 flex-wrap items-center justify-between gap-3">
    <h1 className="m-0 truncate text-xl font-semibold tracking-tight">{title}</h1>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </header>
);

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

/** Was über oder statt einer Liste steht: dass sie lädt, oder warum sie nicht da ist. */
export const ListMessage = ({ query, loading }: { query: UseQueryResult<unknown>; loading: string }) => {
  const reason = whyNotLoaded(query);
  if (reason) return <PageMessage tone="error">{reason}</PageMessage>;
  return query.isLoading ? <PageMessage>{loading}</PageMessage> : null;
};
