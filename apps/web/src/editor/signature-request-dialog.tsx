import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureRequest } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import { useEffect, useRef } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { shownPageImage } from "./signature-page-image";
import { RequestForm, type RequestInput } from "./signature-request-form";
import { RequestList } from "./signature-request-list";

/** Eine Ansage der Live-Region: der Text und ein Schlüssel, der jede Ansage neu macht. */
export type Announcement = { text: string; id: number };

/** Was das Formular braucht: die gespeicherte Version, die der Vorgang einfriert, und ihre Seiten. */
export type Prepared = { version: number; pages: ShownPage[] };

export type RequestDialogProps = {
  open: boolean;
  /** Die Vorgänge der Datei; null, solange sie nicht da sind. */
  requests: SignatureRequest[] | null;
  loading: boolean;
  /** Gesetzt, sobald ein neuer Vorgang vorbereitet ist: dann zeigt der Dialog das Formular. */
  prepared: Prepared | null;
  preparing: boolean;
  creating: boolean;
  failure: string | null;
  /** Was eben geschah (angelegt, abgebrochen), für die Live-Region. */
  notice: Announcement | null;
  editor: PdfEditor;
  onStart: () => void;
  onCreate: (input: RequestInput) => void;
  onBack: () => void;
  onCancelRequest: (request: SignatureRequest) => void;
  /** Der Vorgang, dessen Abbruch gerade unterwegs ist. */
  cancelling: string | null;
  onDownload: (request: SignatureRequest) => void;
  downloading: string | null;
  /** Eine Ansage für die Live-Region, etwa eine verschobene Person; null leert sie. */
  onNotice: (text: string | null) => void;
  onClose: () => void;
};

/**
 * Die Vorgänge der Datei und, nach „Neuer Vorgang …“, das Formular dafür. Die Live-Region steht
 * über beiden und bleibt beim Wechsel stehen, sonst sagte ein Screenreader „angelegt“ nicht an
 * (WCAG 4.1.3); zurück in der Liste geht der Fokus auf „Neuer Vorgang …“.
 */
export const RequestDialog = (props: RequestDialogProps) => {
  const showedForm = useRef(false);
  const back = !props.prepared && showedForm.current;
  useEffect(() => {
    showedForm.current = Boolean(props.prepared);
  });
  return (
    <Dialog open={props.open} title={m.signature_request_dialog_title()} large onClose={props.onClose}>
      {props.open && (
        <div className="flex flex-col gap-4">
          <p
            role="status"
            data-testid="signature-request-notice"
            className={props.notice ? "m-0 text-sm font-medium" : "sr-only"}
          >
            {/* Neu eingehängt bei jeder Ansage: so sagt ein Screenreader auch denselben Text noch einmal. */}
            {/* Nur beim Formular: `creating` gilt noch, während danach die Liste neu lädt. */}
            {props.creating && props.prepared ? (
              <span key="sending">{m.sign_page_sending()}</span>
            ) : (
              props.notice && <span key={props.notice.id}>{props.notice.text}</span>
            )}
          </p>
          {props.prepared ? (
            <NewRequest {...props} prepared={props.prepared} />
          ) : (
            <Requests {...props} focusNew={back} />
          )}
        </div>
      )}
    </Dialog>
  );
};

const NewRequest = ({
  prepared,
  editor,
  creating,
  failure,
  onCreate,
  onBack,
  onNotice,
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
      onNotice={onNotice}
    />
  );
};

const Requests = ({
  requests,
  loading,
  preparing,
  failure,
  cancelling,
  downloading,
  onStart,
  onCancelRequest,
  onDownload,
  onClose,
  focusNew,
}: RequestDialogProps & { focusNew: boolean }) => {
  const start = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur beim Zurückkommen aus dem Formular.
  useEffect(() => {
    if (focusNew) start.current?.focus();
  }, []);
  return (
    // Der Abstand hält, was den Fokus bekommt, über der festgehaltenen Zeile, auch mit einer langen Meldung.
    <div className="flex flex-col gap-4 [&_:is(a,button,input)]:scroll-mb-64">
      <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_dialog_intro()}</p>
      {requests === null ? (
        loading && (
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_dialog_loading()}</p>
        )
      ) : requests.length === 0 ? (
        <p className="m-0 text-sm">{m.signature_request_dialog_none()}</p>
      ) : (
        <RequestList
          requests={requests}
          cancelling={cancelling}
          downloading={downloading}
          onCancel={onCancelRequest}
          onDownload={onDownload}
        />
      )}
      {/* Festgehalten wie im Formular: Unter einer langen Liste sähe man die Meldung am Handy nicht. */}
      <div
        data-testid="signature-requests-footer"
        className="bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap justify-end gap-2 bg-[var(--background)] px-5 pt-2 pb-5 [@media(min-height:23rem)]:sticky"
      >
        {failure && (
          <p role="alert" className="m-0 w-full text-sm text-[var(--danger)]">
            {failure}
          </p>
        )}
        <Button variant="ghost" onClick={onClose}>
          {m.common_close()}
        </Button>
        {/* Nicht `disabled`, solange vorbereitet wird: sonst fiele der Fokus auf die Seite. */}
        <Button
          ref={start}
          variant="primary"
          aria-disabled={preparing || undefined}
          onClick={() => {
            if (!preparing) onStart();
          }}
        >
          {preparing ? m.signature_request_dialog_preparing() : m.signature_request_dialog_new()}
        </Button>
      </div>
    </div>
  );
};
