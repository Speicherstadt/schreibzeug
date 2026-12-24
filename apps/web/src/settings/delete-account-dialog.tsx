import type { AccountContents, DeleteAccount, ManagedAccount } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId } from "react";
import { accountKeys } from "../api/accounts";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { Select } from "../ui/select";

/** Welches Konto gelöscht werden soll, und was die Person bisher für seine Dateien gewählt hat. */
export type DeletePlan = { entry: ManagedAccount; files: "transfer" | "delete"; to: string };

/** Übertragen steht zuerst und ist vorgewählt (#153); an wen, wählt immer der Admin. */
export const planFor = (entry: ManagedAccount): DeletePlan => ({ entry, files: "transfer", to: "" });

/** Was der Server tun soll; null, solange die Wahl fehlt. Ohne Dateien gibt es nichts zu wählen. */
const requestOf = (
  { files, to }: DeletePlan,
  seen: AccountContents | undefined,
): DeleteAccount["files"] | null => {
  if (!seen) return null;
  if (files === "delete" || seen.files === 0) return { action: "delete", seen };
  return to === "" ? null : { action: "transfer", to };
};

const confirmLabel = ({ files }: DeletePlan, contents: AccountContents | undefined): string => {
  if (!contents || contents.files === 0) return m.delete_account_dialog_confirm();
  return files === "delete"
    ? m.delete_account_dialog_confirm_delete()
    : m.delete_account_dialog_confirm_transfer();
};

const muted = "m-0 text-sm text-[var(--muted-foreground)]";

/** Was zum Konto gehört, mit Zahlen; angesagt, sobald es da ist: Der Fokus steht schon auf „Abbrechen“. */
const Contents = ({ contents }: { contents: AccountContents | undefined }) => (
  <div role="status" className="text-sm">
    {contents ? (
      <ul className="m-0 list-none p-0">
        <li>{m.delete_account_dialog_files({ count: contents.files })}</li>
        <li>
          {m.delete_account_dialog_requests({
            count: contents.signatureRequests,
            open: contents.openSignatureRequests,
          })}
        </li>
      </ul>
    ) : (
      <p className={muted}>{m.delete_account_dialog_loading()}</p>
    )}
  </div>
);

const Choice = ({
  label,
  hint,
  checked,
  onSelect,
}: {
  label: string;
  hint: ReactNode;
  checked: boolean;
  onSelect: () => void;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col">
      <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium max-sm:min-h-11">
        <input
          type="radio"
          name="delete-account-files"
          checked={checked}
          onChange={onSelect}
          aria-describedby={id}
        />
        {label}
      </label>
      <p id={id} className={`${muted} pl-6`}>
        {hint}
      </p>
    </div>
  );
};

/** Wohin mit den Dateien: an ein anderes Konto, oder endgültig weg. */
const FilesChoice = ({
  plan,
  contents,
  recipients,
  onChange,
}: {
  plan: DeletePlan;
  contents: AccountContents;
  recipients: ManagedAccount[];
  onChange: (plan: DeletePlan) => void;
}) => (
  <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
    <legend className="mb-1 p-0 text-sm font-semibold">{m.delete_account_dialog_question()}</legend>
    <Choice
      label={m.delete_account_dialog_transfer()}
      hint={m.delete_account_dialog_transfer_hint()}
      checked={plan.files === "transfer"}
      onSelect={() => onChange({ ...plan, files: "transfer" })}
    />
    {plan.files === "transfer" && (
      <Select
        aria-label={m.delete_account_dialog_recipient()}
        className="ml-6 max-sm:[&>select]:h-11"
        value={plan.to}
        onChange={(event) => onChange({ ...plan, to: event.target.value })}
      >
        <option value="" disabled>
          {m.delete_account_dialog_recipient_choose()}
        </option>
        {recipients.map(({ id, name, email }) => (
          <option key={id} value={id}>
            {`${name} (${email})`}
          </option>
        ))}
      </Select>
    )}
    <Choice
      label={m.delete_account_dialog_delete()}
      hint={[
        m.delete_account_dialog_delete_hint(),
        ...(contents.withOthers > 0
          ? [m.delete_account_dialog_delete_others({ count: contents.withOthers })]
          : []),
      ].join(" ")}
      checked={plan.files === "delete"}
      onSelect={() => onChange({ ...plan, files: "delete" })}
    />
  </fieldset>
);

/** Was mit dem Konto selbst geschieht; mit Kontext als Anmeldung auch, dass die Person wiederkommen kann. */
const consequenceOf = (self: boolean, provider: string | undefined): string =>
  [
    self ? m.delete_account_dialog_self() : m.delete_account_dialog_person(),
    ...(provider && !self ? [m.delete_account_dialog_provider({ provider })] : []),
  ].join(" ");

const DELETE_KEY = ["admin", "account-delete"];

/**
 * Löscht ein Konto. Der Aufruf gehört der Seite, nicht dem Dialog: Wer ihn vor der Antwort schließt,
 * erfährt sonst nicht, dass es gescheitert ist. Danach zählt der Dialog neu, denn es können andere
 * Dateien geworden sein (apps/server src/accounts/delete.ts), und die Liste lädt neu: Ein anderer Admin
 * kann das Konto gelöscht oder das Ziel gesperrt haben.
 */
export const useDeleteAccount = (onDeleted: (entry: ManagedAccount) => void) => {
  const { accounts } = useFiles();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationKey: DELETE_KEY,
    mutationFn: ({ entry, files }: { entry: ManagedAccount; files: DeleteAccount["files"] }) =>
      accounts.remove(entry.id, files),
    onSuccess: (_value, { entry }) => onDeleted(entry),
    onError: (_error, { entry }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: accountKeys.contents(entry.id) }),
        queryClient.invalidateQueries({ queryKey: accountKeys.all }),
      ]),
  });
  const start = (chosen: { entry: ManagedAccount; files: DeleteAccount["files"] }) => {
    // `isMutating` gilt sofort, `isPending` erst nach dem nächsten Rendern: für den zweiten Klick zu spät.
    if (!queryClient.isMutating({ mutationKey: DELETE_KEY })) remove.mutate(chosen);
  };
  return { ...remove, start };
};

/**
 * Fragt vor dem Löschen eines Kontos (#153): nennt die Zahl der Dateien und der Unterschriften-Vorgänge
 * und bietet das Übertragen zuerst an. Bleibt bei einem Fehler offen.
 */
export const DeleteAccountDialog = ({
  plan: wanted,
  recipients,
  self,
  remove,
  onChange,
}: {
  /** Leer: geschlossen. */
  plan: DeletePlan | null;
  /** An wen die Dateien gehen können: alle anderen Konten, die nicht gesperrt sind. */
  recipients: ManagedAccount[];
  self: boolean;
  remove: ReturnType<typeof useDeleteAccount>;
  onChange: (plan: DeletePlan | null) => void;
}) => {
  const { accounts, info } = useFiles();
  // Wer inzwischen gesperrt oder gelöscht ist, steht nicht mehr zur Wahl: Dann ist neu zu wählen.
  const plan = wanted && { ...wanted, to: recipients.some(({ id }) => id === wanted.to) ? wanted.to : "" };
  const contents = useQuery({ ...accounts.contents(plan?.entry.id ?? ""), enabled: plan !== null });
  const files = plan && requestOf(plan, contents.data);
  const error = remove.error ?? contents.error;
  return (
    <ConfirmDialog
      asked={
        plan && {
          title: m.delete_account_dialog_title({ name: plan.entry.name }),
          text: consequenceOf(self, info.mode === "server" ? info.oidc?.name : undefined),
          confirm: confirmLabel(plan, contents.data),
        }
      }
      wide
      ready={files !== null && !remove.isPending && !contents.isFetching}
      failure={error ? messageOf(error) : undefined}
      onCancel={() => onChange(null)}
      onConfirm={() => plan && files && remove.start({ entry: plan.entry, files })}
    >
      {!contents.isError && <Contents contents={contents.data} />}
      {plan && contents.data && contents.data.files > 0 && (
        <FilesChoice plan={plan} contents={contents.data} recipients={recipients} onChange={onChange} />
      )}
    </ConfirmDialog>
  );
};
