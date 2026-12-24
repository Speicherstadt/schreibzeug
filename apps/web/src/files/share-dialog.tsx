import { type FileNode, putShareSchema, type ShareRole } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { fieldProps, type InputError, refusedInput, sendingFailed } from "../api/input-error";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { InviteLinks } from "./invite-links";
import { RoleSelect } from "./role-select";
import { ShareRow } from "./share-row";
import { useShareMutation } from "./use-share-mutation";

export type ShareDialogProps = { node: FileNode; open: boolean; onClose: () => void };

/** Who else may open a node and how; the owner adds people by the e-mail of their account. */
export const ShareDialog = ({ node, open, onClose }: ShareDialogProps) => (
  <Dialog open={open} title={m.share_dialog_title({ name: node.name })} onClose={onClose} wide>
    {open && <ShareForm node={node} onClose={onClose} />}
  </Dialog>
);

const ShareForm = ({ node, onClose }: { node: FileNode; onClose: () => void }) => {
  const { queries, commands } = useFiles();
  const shares = useQuery(queries.shares(node.id));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ShareRole>("edit");
  const [error, setError] = useState<InputError | null>(null);
  const share = useShareMutation(node.id, (address: string, given: ShareRole) =>
    commands.share(node.id, address, given),
  );

  const submit = async () => {
    const parsed = putShareSchema.safeParse({ email, role });
    if (!parsed.success)
      return setError(refusedInput(parsed.error.issues[0]?.message ?? m.share_dialog_invalid()));
    // Sonst bliebe dieselbe Meldung stehen, und ein Screenreader sagte sie beim zweiten Mal nicht an.
    setError(null);
    try {
      await share.mutateAsync([parsed.data.email, parsed.data.role]);
      setEmail("");
    } catch (failure) {
      setError(sendingFailed(failure));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{m.share_dialog_email()}</span>
          <Input
            type="email"
            // biome-ignore lint/a11y/noAutofocus: the dialog exists to type this address
            autoFocus
            value={email}
            // i18n-ignore: an example address, the same in every language
            placeholder="name@example.org"
            onChange={(event) => {
              setEmail(event.target.value);
              setError(null);
            }}
            {...fieldProps(error, "share-error")}
          />
        </label>
        <div className="flex gap-2">
          <RoleSelect value={role} label={m.share_dialog_role()} onChange={setRole} />
          <Button
            variant="primary"
            type="submit"
            className={`ml-auto ${TOUCH_SIZE}`}
            disabled={share.isPending}
          >
            {m.share_dialog_share()}
          </Button>
        </div>
        {error && (
          <p id="share-error" role="alert" className="m-0 text-sm text-[var(--danger)]">
            {error.message}
          </p>
        )}
      </form>

      {/* Mit einer Liste von vorhin bleibt es bei ihr: Was eben scheiterte, steht dort, wo es geschah. */}
      {shares.isError && !shares.data && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {messageOf(shares.error)}
        </p>
      )}
      {shares.data && shares.data.length === 0 && (
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.share_dialog_nobody()}</p>
      )}
      {shares.data && shares.data.length > 0 && (
        <ul aria-label={m.share_dialog_shared_with()} className="m-0 flex list-none flex-col p-0">
          {shares.data.map((entry) => (
            <ShareRow key={entry.userId} node={node} entry={entry} />
          ))}
        </ul>
      )}

      <InviteLinks node={node} />

      <div className="flex justify-end">
        <Button variant="outline" onClick={onClose}>
          {m.common_done()}
        </Button>
      </div>
    </div>
  );
};
