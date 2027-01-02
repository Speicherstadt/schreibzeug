import type { ManagedAccount } from "@schreibzeug/files-api";
import { Ellipsis, Lock, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { formatDay, formatSize } from "../lib/format";
import { m } from "../paraglide/messages";
import { Failure } from "../ui/failure";
import { MenuButton, type MenuItem } from "../ui/menu";

/** Was der Admin an einem Konto tut. */
export type AccountAction =
  | { kind: "lock"; locked: boolean }
  | { kind: "role"; admin: boolean }
  | { kind: "reset" }
  | { kind: "delete" };

export type RowState = {
  /** Das eigene Konto: kein Sperren (der Server lehnt es ab), kein Link (dafür gibt es „Passwort“). */
  self: boolean;
  /** Der einzige Admin ohne Sperre: Er behält Rolle und Konto (der Server lehnt es sonst ab). */
  lastAdmin: boolean;
  /** Eine Änderung läuft: keine zweite, bis sie zurück ist. */
  busy: boolean;
  /** Warum die letzte Aktion an diesem Konto nicht ging. */
  failure: string | null;
};

/** Ein Merkmal, das nicht nur an der Farbe hängt: Icon und Wort. */
const Badge = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-xs font-medium">
    {icon}
    {children}
  </span>
);

const detailsOf = (entry: ManagedAccount): string =>
  [
    entry.lastSignInAt
      ? m.accounts_section_last_sign_in({ date: formatDay(entry.lastSignInAt) })
      : m.accounts_section_never(),
    m.accounts_section_used({ size: formatSize(entry.usedBytes) }),
  ].join(" · ");

const lockItem = (entry: ManagedAccount, busy: boolean, act: (action: AccountAction) => void): MenuItem =>
  entry.locked
    ? {
        label: m.accounts_section_unlock(),
        disabled: busy,
        onSelect: () => act({ kind: "lock", locked: false }),
      }
    : {
        label: m.accounts_section_lock(),
        danger: true,
        disabled: busy,
        onSelect: () => act({ kind: "lock", locked: true }),
      };

const menuOf = (
  entry: ManagedAccount,
  { self, lastAdmin, busy }: RowState,
  act: (action: AccountAction) => void,
): MenuItem[][] => [
  [
    entry.role === "admin"
      ? {
          label: m.accounts_section_remove_admin(),
          disabled: busy || lastAdmin,
          onSelect: () => act({ kind: "role", admin: false }),
        }
      : {
          label: m.accounts_section_make_admin(),
          disabled: busy,
          onSelect: () => act({ kind: "role", admin: true }),
        },
    ...(entry.canReset && !self
      ? [{ label: m.accounts_section_reset_link(), disabled: busy, onSelect: () => act({ kind: "reset" }) }]
      : []),
  ],
  [
    ...(self ? [] : [lockItem(entry, busy, act)]),
    {
      label: m.accounts_section_delete(),
      danger: true,
      disabled: busy || lastAdmin,
      onSelect: () => act({ kind: "delete" }),
    },
  ],
];

/** Eine Zeile der Liste „Konten“: wer, ob Admin oder gesperrt, und das Menü „…“. */
export const AccountRow = ({
  entry,
  state,
  act,
}: {
  entry: ManagedAccount;
  state: RowState;
  act: (action: AccountAction) => void;
}) => (
  <li
    data-account={entry.email}
    className="flex scroll-mt-(--done) flex-wrap [&_button]:scroll-mt-(--done) items-center gap-2 border-b border-[var(--border)] py-2"
  >
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
        <span className="truncate">
          {entry.name}{" "}
          {state.self && <span className="text-[var(--muted-foreground)]">{m.accounts_section_you()}</span>}
        </span>
        {entry.role === "admin" && (
          <Badge icon={<ShieldCheck size={12} aria-hidden />}>{m.accounts_section_admin()}</Badge>
        )}
        {entry.locked && <Badge icon={<Lock size={12} aria-hidden />}>{m.accounts_section_locked()}</Badge>}
      </span>
      <span className="truncate text-xs text-[var(--muted-foreground)]">{entry.email}</span>
      <span className="text-xs text-[var(--muted-foreground)]">{detailsOf(entry)}</span>
    </span>
    <MenuButton
      label={m.accounts_section_more({ name: entry.name })}
      variant="ghost"
      touch
      align="right"
      groups={menuOf(entry, state, act)}
    >
      <Ellipsis size={15} />
    </MenuButton>
    {state.failure && <Failure className="w-full [overflow-wrap:anywhere]">{state.failure}</Failure>}
  </li>
);
