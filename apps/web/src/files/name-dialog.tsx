import { nodeNameSchema } from "@schreibzeug/files-api";
import { useState } from "react";
import { fieldProps, refusedInput, sendingFailed } from "../api/input-error";
import { useInputError } from "../api/use-input-error";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { useShown } from "../ui/use-shown";

export type NameDialogProps = {
  open: boolean;
  title: string;
  label: string;
  initialName: string;
  confirm: string;
  /** `isOpen`: ob der Dialog noch offen ist, wenn die Antwort kommt; nur dann darf sie die Seite wechseln. */
  onSubmit: (name: string, isOpen: () => boolean) => Promise<unknown>;
  /** Es scheiterte, als der Dialog schon zu war. */
  onLateFailure?: (failure: unknown, name: string) => void;
  onClose: () => void;
};

/** Asks for a name, checks it like the server does, and shows the server's answer when it refuses. */
export const NameDialog = (props: NameDialogProps) => (
  <Dialog open={props.open} title={props.title} onClose={props.onClose}>
    <NameForm {...props} />
  </Dialog>
);

/**
 * Selects the name without its extension, so typing replaces only the part people rename. On focus,
 * after it: the dialog focuses the field when it opens, and WebKit (Safari, the desktop app on
 * macOS and Linux) places the caret after the focus event, over a selection made before.
 */
const selectBaseName = (input: HTMLInputElement) => {
  const dot = input.value.lastIndexOf(".");
  input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
};

const NameForm = ({ label, initialName, confirm, onSubmit, onLateFailure, onClose }: NameDialogProps) => {
  const [name, setName] = useState(initialName);
  const { error, fail, clear } = useInputError();
  const [busy, setBusy] = useState(false);
  const shown = useShown();

  const submit = async () => {
    const parsed = nodeNameSchema.safeParse(name);
    if (!parsed.success)
      return fail(refusedInput(parsed.error.issues[0]?.message ?? m.name_dialog_invalid()));
    setBusy(true);
    try {
      await onSubmit(parsed.data, () => shown.current);
      if (shown.current) onClose();
    } catch (failure) {
      if (shown.current) fail(sendingFailed(failure));
      else onLateFailure?.(failure, parsed.data);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{label}</span>
        <Input
          onFocus={(event) => {
            const input = event.currentTarget;
            requestAnimationFrame(() => selectBaseName(input));
          }}
          // biome-ignore lint/a11y/noAutofocus: the dialog exists to type this name
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clear();
          }}
          {...fieldProps(error, "name-error")}
        />
      </label>
      {error && (
        <p key={error.attempt} id="name-error" role="alert" className="m-0 text-sm text-[var(--danger)]">
          {error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {confirm}
        </Button>
      </div>
    </form>
  );
};
