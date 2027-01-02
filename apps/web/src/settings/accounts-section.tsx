import type { ManagedAccount, ResetLink } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { type FocusEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { useUser } from "../account/context";
import { useSignOut } from "../account/use-sign-out";
import { accountKeys } from "../api/accounts";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { mayHaveWorked, sentOnline } from "../api/lost";
import { shortName } from "../files/table-notice";
import { formatDayTime } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { type Confirmation, ConfirmDialog } from "../ui/confirm-dialog";
import { CopyLine } from "../ui/copy-line";
import { Failure } from "../ui/failure";
import { NotLoaded } from "../ui/not-loaded";
import { StaleList } from "../ui/stale-list";
import { useNotice } from "../ui/use-notice";
import { type AccountAction, AccountRow } from "./account-row";
import { DeleteAccountDialog, type DeletePlan, planFor, useDeleteAccount } from "./delete-account-dialog";
import { type Done, DoneNotice } from "./done-notice";

/** Was gleich oder nach einer Rückfrage läuft; das Löschen fragt in einem eigenen Dialog. */
type Chosen = { entry: ManagedAccount; action: Exclude<AccountAction, { kind: "delete" }> };

const doneText = ({ entry, action }: Chosen): string => {
  const name = shortName(entry.name);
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
const confirmationOf = ({ entry, action }: Chosen, self: boolean): Confirmation | null => {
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
 * Hält den Fokus bei den Konten, wenn mit einer Zeile oder dem Dialog geht, was ihn zuletzt hatte: Auch ein
 * anderer Admin kann das Konto gelöscht haben. Sonst fiele er an die Seite (WCAG 2.4.3); wer inzwischen
 * anderswo ist, behält ihn. Der Dialog hängt am `body`, meldet seinen Fokus aber wie jedes Portal hierher.
 */
const useFocusKept = (section: RefObject<HTMLElement | null>) => {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (last.current?.isConnected === false && document.activeElement === document.body)
      section.current?.focus();
  });
  return {
    onFocus: (event: FocusEvent) => {
      last.current = event.target;
    },
    // Ein Klick auf eine freie Stelle der Seite ist auch „anderswo“. Was React aushängt, meldet kein `blur`,
    // und beim Wechsel des Fensters bleibt das Element das aktive.
    onBlur: (event: FocusEvent) => {
      if (document.activeElement !== event.target) last.current = null;
    },
  };
};

/** Welche Aktion an welchem Konto scheiterte, und was darüber zu sagen ist. */
const failureOfRun = (run: { variables: Chosen; error: Error; context: boolean | undefined }) => {
  const { id, name } = run.variables.entry;
  const text = mayHaveWorked(run)
    ? m.accounts_section_unsure({ name })
    : m.accounts_section_failed({ name, reason: messageOf(run.error) });
  return { id, text };
};

const AccountList = ({
  list,
  me,
  busy,
  failureOf,
  act,
}: {
  list: ManagedAccount[];
  me: string;
  busy: boolean;
  failureOf: (entry: ManagedAccount) => string | null;
  act: (entry: ManagedAccount, action: AccountAction) => void;
}) => (
  <ul className="m-0 flex list-none flex-col p-0">
    {list.map((entry) => {
      const lastAdmin = entry.role === "admin" && !entry.locked && activeAdmins(list) <= 1;
      return (
        <AccountRow
          key={entry.id}
          entry={entry}
          state={{ self: entry.id === me, lastAdmin, busy, failure: failureOf(entry) }}
          act={(action) => act(entry, action)}
        />
      );
    })}
  </ul>
);

/**
 * Die Konten des Servers, nur für Admins (#153): sperren und entsperren, löschen, die Admin-Rolle
 * weitergeben, einen Link zum Zurücksetzen des Passworts erzeugen, den der Admin selbst weitergibt.
 */
export const AccountsSection = () => {
  const { accounts } = useFiles();
  const me = useUser();
  const queryClient = useQueryClient();
  const headingId = useId();
  const list = useQuery(accounts.list());
  const [done, say] = useNotice<Done>();
  const section = useRef<HTMLElement>(null);
  const [link, setLink] = useState<{ name: string; email: string; link: ResetLink } | null>(null);
  const [asking, setAsking] = useState<Chosen | null>(null);
  const [deleting, setDeleting] = useState<DeletePlan | null>(null);
  const signOut = useSignOut();
  const focusKept = useFocusKept(section);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: accountKeys.all });
    void queryClient.invalidateQueries({ queryKey: accountKeys.me });
  };
  const run = useMutation({
    mutationFn: async ({ entry, action }: Chosen) => {
      if (action.kind === "lock") return accounts.setLocked(entry.id, action.locked);
      if (action.kind === "role") return accounts.setRole(entry.id, action.admin ? "admin" : "user");
      setLink({ name: entry.name, email: entry.email, link: await accounts.resetLink(entry.id) });
    },
    onMutate: () => {
      say(null);
      return sentOnline();
    },
    // Der neue Link steht mit dem Namen schon auf der Seite und hat den Fokus.
    onSuccess: (_value, chosen) => say({ text: doneText(chosen), heard: chosen.action.kind === "reset" }),
    onSettled: refresh,
  });
  const remove = useDeleteAccount(({ id, name }) => {
    // Das eigene Konto gibt es nicht mehr: Abmelden räumt das Cookie weg und führt zur Anmeldung. Bis
    // dahin gilt es als in Arbeit, sonst böte der Dialog wieder „Abbrechen“ und „Konto löschen“ an.
    if (id === me.id) return signOut();
    setDeleting(null);
    say({ text: m.accounts_section_deleted_done({ name: shortName(name) }) });
    refresh();
  });
  /** Der Fokus geht zurück an das Menü der Zeile, aus dem der Link kam, nicht an die Seite. */
  const closeLink = (email: string) => {
    section.current
      ?.querySelector<HTMLElement>(`li[data-account="${CSS.escape(email)}"] [aria-haspopup="menu"]`)
      ?.focus();
    setLink(null);
  };
  const act = (entry: ManagedAccount, action: AccountAction) => {
    if (action.kind === "delete") {
      remove.forget();
      run.reset();
      say(null);
      return setDeleting(planFor(entry));
    }
    const chosen = { entry, action };
    if (confirmationOf(chosen, entry.id === me.id)) setAsking(chosen);
    else run.mutate(chosen);
  };
  const failure = run.isError ? failureOfRun(run) : null;
  const inList = list.data?.some(({ id }) => id === failure?.id);
  return (
    <section
      ref={section}
      tabIndex={-1}
      {...focusKept}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 outline-none"
    >
      <DoneNotice done={done} rows={section} />
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="m-0 text-base font-semibold">
          {m.accounts_section_title()}
        </h2>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.accounts_section_hint()}</p>
      </div>
      {/* Sonst in der Zeile des Kontos; hat es inzwischen jemand gelöscht, gibt es die nicht mehr. */}
      {failure && !inList && (
        <Failure within={section} className="[overflow-wrap:anywhere]">
          {failure.text}
        </Failure>
      )}
      {/* Nicht `Failure`: Das Laden hat niemand ausgelöst, die Seite soll dafür nicht springen. */}
      {!list.data && (
        <NotLoaded query={list}>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.accounts_section_loading()}</p>
        </NotLoaded>
      )}
      <StaleList query={list} />
      {/* Solange der Dialog offen ist, steht der Fehler darin. */}
      {!deleting && remove.failure && <Failure>{remove.failure}</Failure>}
      {link && <LinkBox name={link.name} link={link.link} onClose={() => closeLink(link.email)} />}
      {list.data && (
        <AccountList
          list={list.data}
          me={me.id}
          busy={run.isPending || remove.isPending}
          failureOf={({ id }) => (id === failure?.id ? failure.text : null)}
          act={act}
        />
      )}
      <ConfirmDialog
        asked={asking && confirmationOf(asking, asking.entry.id === me.id)}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) run.mutate(asking);
          setAsking(null);
        }}
      />
      <DeleteAccountDialog
        plan={deleting}
        recipients={(list.data ?? []).filter(({ id, locked }) => id !== deleting?.entry.id && !locked)}
        self={deleting?.entry.id === me.id}
        remove={remove}
        onChange={setDeleting}
      />
    </section>
  );
};
