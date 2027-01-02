import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureRequest } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useFiles } from "../api/context";
import { useEmbed } from "../embed/bridge";
import { m } from "../paraglide/messages";
import { Button, PHONE_WRAPPING } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { NotLoaded } from "../ui/not-loaded";
import { shownPageImage } from "./signature-page-image";
import { RequestForm, type RequestInput } from "./signature-request-form";
import { RequestList } from "./signature-request-list";

/** Eine Ansage der Live-Region: der Text und ein Schlüssel, der jede Ansage neu macht. */
export type Announcement = { text: string; id: number };

/** Was das Formular braucht: die gespeicherte Version, die der Vorgang einfriert, und ihre Seiten. */
export type Prepared = { version: number; pages: ShownPage[] };

export type RequestDialogProps = {
  open: boolean;
  /** Die Abfrage der Vorgänge der Datei. */
  requests: UseQueryResult<SignatureRequest[]>;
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
  /** Die Person an der Stelle `at` bekommt ihren Link noch einmal. */
  onMailAgain: (request: SignatureRequest, at: number) => void;
  /** Wohin gerade noch einmal verschickt wird. */
  mailingAgain: { id: string; at: number } | null;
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

/** Ob Schreibzeug die Links verschicken kann. Eingebettet nicht: Dort verschickt sie Kontext (docs/kontext.md). */
const useCanMail = (): boolean => {
  const { info } = useFiles();
  const { embedded } = useEmbed();
  return info.mode === "server" && info.signatureMail === true && !embedded;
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
  const canMail = useCanMail();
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
      canMail={canMail}
      pending={creating}
      failure={failure}
      onSubmit={onCreate}
      onCancel={onBack}
      onNotice={onNotice}
    />
  );
};

const Requests = ({
  requests: query,
  preparing,
  failure,
  cancelling,
  downloading,
  mailingAgain,
  onStart,
  onCancelRequest,
  onDownload,
  onMailAgain,
  onClose,
  focusNew,
}: RequestDialogProps & { focusNew: boolean }) => {
  const requests = query.data;
  const canMail = useCanMail();
  // In Kontexts Frame kann ein Vorgang stehen, der außerhalb davon per E-Mail verschickt wurde.
  const mails = canMail || requests?.some(({ signers }) => signers.some(({ mail }) => mail !== null));
  const start = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur beim Zurückkommen aus dem Formular.
  useEffect(() => {
    if (focusNew) start.current?.focus();
  }, []);
  return (
    // Der Abstand hält, was den Fokus bekommt, über der festgehaltenen Zeile, auch mit einer langen Meldung.
    <div className="flex flex-col gap-4 [&_:is(a,button,input)]:scroll-mb-64">
      <p className="m-0 text-sm text-[var(--muted-foreground)]">
        {mails ? m.signature_request_dialog_intro_mail() : m.signature_request_dialog_intro()}
      </p>
      {requests === undefined ? (
        <NotLoaded query={query} about={m.signature_request_dialog_not_loaded}>
          <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.signature_request_dialog_loading()}</p>
        </NotLoaded>
      ) : requests.length === 0 ? (
        <p className="m-0 text-sm">{m.signature_request_dialog_none()}</p>
      ) : (
        <RequestList
          requests={requests}
          cancelling={cancelling}
          downloading={downloading}
          canMail={canMail}
          mailingAgain={mailingAgain}
          onMailAgain={onMailAgain}
          onCancel={onCancelRequest}
          onDownload={onDownload}
        />
      )}
      {/* Festgehalten wie im Formular: Unter einer langen Liste sähe man die Meldung am Handy nicht. */}
      <div
        data-testid="signature-requests-footer"
        className="bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--background)] px-5 pt-3 pb-5 [@media(min-height:23rem)]:sticky"
      >
        {failure && (
          <p role="alert" className="m-0 w-full text-sm text-[var(--danger)]">
            {failure}
          </p>
        )}
        <Button variant="ghost" className={PHONE_WRAPPING} onClick={onClose}>
          {m.common_close()}
        </Button>
        <Button ref={start} variant="primary" className={PHONE_WRAPPING} busy={preparing} onClick={onStart}>
          {preparing ? m.signature_request_dialog_preparing() : m.signature_request_dialog_new()}
        </Button>
      </div>
    </div>
  );
};
