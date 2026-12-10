import type { ManagedAccount, ResetLink } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useUser } from "../account/context";
import { accountKeys } from "../api/accounts";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { formatDayTime } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { CopyLine } from "../ui/copy-line";
import { Dialog } from "../ui/dialog";
import { type AccountAction, AccountRow } from "./account-row";

type Chosen = { entry: ManagedAccount; action: AccountAction };

const doneText = ({ entry: { name }, action }: Chosen): string => {
  if (action.kind === "lock")
    return action.locked
      ? m.accounts_section_locked_done({ name })
      : m.accounts_section_unlocked_done({ name });
  if (action.kind === "role")
    return action.admin ? m.accounts_section_admin_done({ name }) : m.accounts_section_user_done({ name });
  return m.accounts_section_reset_done({ name });
};

/**
 * Was erst gefragt wird: Sperren (die Person ist sofort überall abgemeldet) und die eigene
 * Admin-Rolle abgeben (danach sind diese Konten nicht mehr zu sehen).
 */
const confirmationOf = ({ entry, action }: Chosen, self: boolean) => {
  if (action.kind === "lock" && action.locked)
    return {
      title: m.accounts_section_confirm_lock_title({ name: entry.name }),
      text: m.accounts_section_confirm_lock_text({ name: entry.name }),
      confirm: m.accounts_section_lock(),
    };
  if (action.kind === "role" && !action.admin && self)
    return {
      title: m.accounts_section_confirm_give_up_title(),
      text: m.accounts_section_confirm_give_up_text(),
      confirm: m.accounts_section_confirm_give_up(),
    };
  return null;
};

const ConfirmDialog = ({
  chosen,
  self,
  onCancel,
  onConfirm,
}: {
  chosen: Chosen | null;
  self: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const asked = chosen && confirmationOf(chosen, self);
  return (
    <Dialog open={Boolean(asked)} title={asked?.title ?? ""} onClose={onCancel}>
      {asked && (
        <>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{asked.text}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className={TOUCH_SIZE} onClick={onCancel}>
              {m.common_cancel()}
            </Button>
            <Button variant="primary" className={TOUCH_SIZE} onClick={onConfirm}>
              {asked.confirm}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
};

/** Der Link, bis er geschlossen wird; beim Erscheinen mit dem Fokus im Feld, zum Kopieren. */
const LinkBox = ({ name, link, onClose }: { name: string; link: ResetLink; onClose: () => void }) => {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (link.token) field.current?.focus();
  }, [link.token]);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--muted)]/40 p-3">
      <div className="flex items-start gap-2">
        <p className="m-0 flex-1 text-sm">
          {m.accounts_section_reset_created({ name, date: formatDayTime(link.expiresAt) })}
        </p>
        <Button
          variant="ghost"
          className="max-sm:h-11 max-sm:min-w-11"
          aria-label={m.accounts_section_close_link()}
          onClick={onClose}
        >
          <X size={15} />
        </Button>
      </div>
      <CopyLine
        inputRef={field}
        label={m.accounts_section_reset_link()}
        value={`${window.location.origin}/reset/${link.token}`}
      />
    </div>
  );
};

/** Admins ohne Sperre: Der letzte von ihnen behält die Rolle (apps/server src/accounts/status.ts). */
const activeAdmins = (list: ManagedAccount[]): number =>
  list.filter((entry) => entry.role === "admin" && !entry.locked).length;

/**
 * Die Konten des Servers, nur für Admins (#153): sperren und entsperren, die Admin-Rolle weitergeben,
 * einen Link zum Zurücksetzen des Passworts erzeugen, den der Admin selbst weitergibt.
 */
export const AccountsSection = () => {
  const { accounts } = useFiles();
  const me = useUser();
  const queryClient = useQueryClient();
  const headingId = useId();
  const list = useQuery(accounts.list());
  const [said, setSaid] = useState("");
  const section = useRef<HTMLElement>(null);
  const [link, setLink] = useState<{ name: string; email: string; link: ResetLink } | null>(null);
  const [asking, setAsking] = useState<Chosen | null>(null);
  const run = useMutation({
    mutationFn: async ({ entry, action }: Chosen) => {
      if (action.kind === "lock") return accounts.setLocked(entry.id, action.locked);
      if (action.kind === "role") return accounts.setRole(entry.id, action.admin ? "admin" : "user");
      setLink({ name: entry.name, email: entry.email, link: await accounts.resetLink(entry.id) });
    },
    onMutate: () => setSaid(""),
    onSuccess: (_value, chosen) => setSaid(doneText(chosen)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountKeys.all });
      void queryClient.invalidateQueries({ queryKey: accountKeys.me });
    },
  });
  /** Der Fokus geht zurück an das Menü der Zeile, aus dem der Link kam, nicht an die Seite. */
  const closeLink = (email: string) => {
    section.current
      ?.querySelector<HTMLElement>(`li[data-account="${CSS.escape(email)}"] [aria-haspopup="menu"]`)
      ?.focus();
    setLink(null);
  };
  const act = (chosen: Chosen) =>
    confirmationOf(chosen, chosen.entry.id === me.id) ? setAsking(chosen) : run.mutate(chosen);
  const admins = activeAdmins(list.data ?? []);
  return (
    <section ref={section} aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="m-0 text-base font-semibold">
          {m.accounts_section_title()}
        </h2>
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
      {link && <LinkBox name={link.name} link={link.link} onClose={() => closeLink(link.email)} />}
      {list.isPending && (
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.accounts_section_loading()}</p>
      )}
      {list.data && (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.data.map((entry) => {
            const self = entry.id === me.id;
            const lastAdmin = entry.role === "admin" && !entry.locked && admins <= 1;
            return (
              <AccountRow
                key={entry.id}
                entry={entry}
                state={{ self, lastAdmin, busy: run.isPending }}
                act={(action) => act({ entry, action })}
              />
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        chosen={asking}
        self={asking?.entry.id === me.id}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) run.mutate(asking);
          setAsking(null);
        }}
      />
    </section>
  );
};
