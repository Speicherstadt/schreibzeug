import type { ManagedAccount, ResetLink } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { useUser } from "../account/context";
import { accountKeys } from "../api/accounts";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { formatDay, formatDayTime, formatSize } from "../lib/format";
import { m } from "../paraglide/messages";
import { CopyLine } from "../ui/copy-line";
import { MenuButton, type MenuItem } from "../ui/menu";

/** Was der Admin an einem Konto tut; die Antwort sagt die Statuszeile über der Liste. */
type Action = { kind: "lock"; locked: boolean } | { kind: "role"; admin: boolean } | { kind: "reset" };

const doneText = (action: Action, name: string): string => {
  if (action.kind === "lock")
    return action.locked
      ? m.accounts_section_locked_done({ name })
      : m.accounts_section_unlocked_done({ name });
  if (action.kind === "role")
    return action.admin ? m.accounts_section_admin_done({ name }) : m.accounts_section_user_done({ name });
  return "";
};

const summaryOf = (entry: ManagedAccount): string =>
  [
    entry.role === "admin" ? m.accounts_section_admin() : null,
    entry.locked ? m.accounts_section_locked() : null,
    entry.lastSignInAt
      ? m.accounts_section_last_sign_in({ date: formatDay(entry.lastSignInAt) })
      : m.accounts_section_never(),
    m.accounts_section_used({ size: formatSize(entry.usedBytes) }),
  ]
    .filter(Boolean)
    .join(" · ");

/** Die Wahl im Menü einer Zeile: Sperren gibt es für das eigene Konto nicht, der Server lehnt es ab. */
const menuOf = (entry: ManagedAccount, self: boolean, act: (action: Action) => void): MenuItem[][] => [
  [
    entry.role === "admin"
      ? { label: m.accounts_section_remove_admin(), onSelect: () => act({ kind: "role", admin: false }) }
      : { label: m.accounts_section_make_admin(), onSelect: () => act({ kind: "role", admin: true }) },
    ...(entry.hasPassword
      ? [{ label: m.accounts_section_reset_link(), onSelect: () => act({ kind: "reset" }) }]
      : []),
  ],
  self
    ? []
    : [
        entry.locked
          ? { label: m.accounts_section_unlock(), onSelect: () => act({ kind: "lock", locked: false }) }
          : {
              label: m.accounts_section_lock(),
              danger: true,
              onSelect: () => act({ kind: "lock", locked: true }),
            },
      ],
];

const AccountRow = ({ entry, act }: { entry: ManagedAccount; act: (action: Action) => void }) => {
  const self = useUser().id === entry.id;
  return (
    <li data-account={entry.email} className="flex items-center gap-2 border-b border-[var(--border)] py-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">
          {entry.name}{" "}
          {self && <span className="text-[var(--muted-foreground)]">{m.accounts_section_you()}</span>}
        </span>
        <span className="truncate text-xs text-[var(--muted-foreground)]">{entry.email}</span>
        <span className="text-xs text-[var(--muted-foreground)]">{summaryOf(entry)}</span>
      </span>
      <MenuButton
        label={m.accounts_section_more({ name: entry.name })}
        variant="ghost"
        touch
        align="right"
        groups={menuOf(entry, self, act)}
      >
        <Ellipsis size={15} />
      </MenuButton>
    </li>
  );
};

/**
 * Die Konten des Servers, nur für Admins (#153): sperren und entsperren, die Admin-Rolle weitergeben,
 * einen Link zum Zurücksetzen des Passworts erzeugen, den der Admin selbst weitergibt.
 */
export const AccountsSection = () => {
  const { accounts } = useFiles();
  const queryClient = useQueryClient();
  const list = useQuery(accounts.list());
  const [said, setSaid] = useState("");
  const [link, setLink] = useState<{ name: string; link: ResetLink } | null>(null);
  const run = useMutation({
    mutationFn: async ({ entry, action }: { entry: ManagedAccount; action: Action }) => {
      if (action.kind === "lock") return accounts.setLocked(entry.id, action.locked);
      if (action.kind === "role") return accounts.setRole(entry.id, action.admin ? "admin" : "user");
      setLink({ name: entry.name, link: await accounts.resetLink(entry.id) });
    },
    onMutate: () => {
      setSaid("");
      setLink(null);
    },
    onSuccess: (_value, { entry, action }) => setSaid(doneText(action, entry.name)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountKeys.all });
      void queryClient.invalidateQueries({ queryKey: accountKeys.me });
    },
  });
  return (
    <section aria-label={m.accounts_section_title()} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-base font-semibold">{m.accounts_section_title()}</h2>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.accounts_section_hint()}</p>
      </div>
      <p role="status" className="m-0 text-sm">
        {said}
      </p>
      {run.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {messageOf(run.error)}
        </p>
      )}
      {list.isError && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {messageOf(list.error)}
        </p>
      )}
      {link && (
        <div className="flex flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--muted)]/40 p-3">
          <p className="m-0 text-sm">
            {m.accounts_section_reset_created({ name: link.name, date: formatDayTime(link.link.expiresAt) })}
          </p>
          <CopyLine
            label={m.accounts_section_reset_link()}
            value={`${window.location.origin}/reset/${link.link.token}`}
          />
        </div>
      )}
      {list.data && (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.data.map((entry) => (
            <AccountRow key={entry.id} entry={entry} act={(action) => run.mutate({ entry, action })} />
          ))}
        </ul>
      )}
    </section>
  );
};
