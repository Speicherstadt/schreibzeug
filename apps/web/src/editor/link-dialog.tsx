import type { LinkDraft } from "@schreibzeug/editor-core";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";

export type LinkDialogProps = {
  /** What the dialog edits; null closes it. */
  draft: LinkDraft | null;
  onClose: () => void;
};

/** Address and text of a link, as web-apps' hyperlink dialog asks for them (without bookmarks). */
export const LinkDialog = ({ draft, onClose }: LinkDialogProps) => (
  <Dialog
    open={draft !== null}
    title={draft?.existing ? m.link_dialog_edit_title() : m.link_dialog_insert_title()}
    onClose={onClose}
  >
    {draft && <LinkForm draft={draft} onClose={onClose} />}
  </Dialog>
);

const LinkForm = ({ draft, onClose }: { draft: LinkDraft; onClose: () => void }) => {
  const [url, setUrl] = useState(draft.link.url);
  const [text, setText] = useState(draft.link.text);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        draft.apply({ url, text });
        onClose();
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{m.link_dialog_address()}</span>
        <Input
          // biome-ignore lint/a11y/noAutofocus: the dialog exists to type this address
          autoFocus
          required
          value={url}
          // i18n-ignore: a URL scheme, the same in every language
          placeholder="https://"
          onChange={(event) => setUrl(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{m.link_dialog_text()}</span>
        <Input value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button variant="primary" type="submit" disabled={!url.trim()}>
          {draft.existing ? m.link_dialog_change() : m.common_insert()}
        </Button>
      </div>
    </form>
  );
};
