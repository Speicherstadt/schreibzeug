import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureRequest } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import { useRef } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { shownPageImage } from "./signature-page-image";
import { RequestForm, type RequestInput } from "./signature-request-form";
import { RequestList } from "./signature-request-list";

/** Was das Formular braucht: die gespeicherte Version, die der Vorgang einfriert, und ihre Seiten. */
export type Prepared = { version: number; pages: ShownPage[] };

export type RequestDialogProps = {
  open: boolean;
  /** Die Vorgänge der Datei; null, solange sie laden. */
  requests: SignatureRequest[] | null;
  /** Gesetzt, sobald ein neuer Vorgang vorbereitet ist: dann zeigt der Dialog das Formular. */
  prepared: Prepared | null;
  preparing: boolean;
  creating: boolean;
  failure: string | null;
  /** Was eben geschah (angelegt, abgebrochen), für die Live-Region. */
  notice: string | null;
  editor: PdfEditor;
  onStart: () => void;
  onCreate: (input: RequestInput) => void;
  onBack: () => void;
  onCancelRequest: (request: SignatureRequest) => void;
  onDownload: (request: SignatureRequest) => void;
  onClose: () => void;
};

/** Die Vorgänge der Datei und, nach „Neuer Vorgang …“, das Formular dafür. */
export const RequestDialog = (props: RequestDialogProps) => (
  <Dialog open={props.open} title={m.signature_request_dialog_title()} large onClose={props.onClose}>
    {props.open &&
      (props.prepared ? <NewRequest {...props} prepared={props.prepared} /> : <Requests {...props} />)}
  </Dialog>
);

const NewRequest = ({
  prepared,
  editor,
  creating,
  failure,
  onCreate,
  onBack,
}: RequestDialogProps & { prepared: Prepared }) => {
  // Je Seite einmal gemalt, solange der Dialog das Formular zeigt.
  const images = useRef(new Map<number, string | null>());
  const imageOf = (page: number) => {
    const shown = prepared.pages[page];
    if (!shown) return null;
    if (!images.current.has(page)) images.current.set(page, shownPageImage(editor.pages, page, shown));
    return images.current.get(page) ?? null;
  };
  return (
    <RequestForm
      pages={prepared.pages}
      imageOf={imageOf}
      pending={creating}
      failure={failure}
      onSubmit={onCreate}
      onCancel={onBack}
    />
  );
};

const Requests = ({
  requests,
  preparing,
  failure,
  onStart,
  onCancelRequest,
  onDownload,
  onClose,
  notice,
}: RequestDialogProps) => (
  <div className="flex flex-col gap-4">
    <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_dialog_intro()}</p>
    {/* Immer da, damit ein Screenreader „angelegt“ und „abgebrochen“ ansagt (WCAG 4.1.3). */}
    <p role="status" className="m-0 text-sm font-medium empty:hidden">
      {notice ?? ""}
    </p>
    {requests === null ? (
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_dialog_loading()}</p>
    ) : requests.length === 0 ? (
      <p className="m-0 text-sm">{m.signature_request_dialog_none()}</p>
    ) : (
      <RequestList requests={requests} onCancel={onCancelRequest} onDownload={onDownload} />
    )}
    {failure && (
      <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
        {failure}
      </p>
    )}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>
        {m.common_close()}
      </Button>
      <Button variant="primary" disabled={preparing} onClick={onStart}>
        {preparing ? m.signature_request_dialog_preparing() : m.signature_request_dialog_new()}
      </Button>
    </div>
  </div>
);
