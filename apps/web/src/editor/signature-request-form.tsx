import { INVITE_DAYS } from "@schreibzeug/files-api";
import type { ShownPage } from "@schreibzeug/pdf-sign";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type Dispatch,
  type FormEvent,
  type SetStateAction,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { daysLabel } from "../files/invite-links";
import { m } from "../paraglide/messages";
import { Button, PHONE_WRAPPING } from "../ui/button";
import { Select } from "../ui/select";
import { useFocusLater } from "../ui/use-focus-later";
import { FieldPage } from "./signature-field-page";
import {
  addedFieldPoint,
  changeField,
  emptySigner,
  fieldAt,
  moveField,
  placedOn,
  problemOf,
  type SignerDraft,
} from "./signature-fields";
import { MailChoice, nameOf, OrderChoice, SignerRows } from "./signature-request-signers";

type Days = (typeof INVITE_DAYS)[number];

export type RequestInput = { signers: SignerDraft[]; days: Days; ordered: boolean; mail: boolean };

export type RequestFormProps = {
  /** Die Seiten, wie ein Leser sie zeigt (pdf-sign `shownPages`). */
  pages: ShownPage[];
  /** Das Bild einer Seite; null, wenn die Engine sie nicht malt (dann eine weiße Fläche). */
  imageOf: (page: number) => string | null;
  /** Ob Schreibzeug die Links verschicken kann; dann ist es vorausgewählt. */
  canMail: boolean;
  pending: boolean;
  failure: string | null;
  onSubmit: (input: RequestInput) => void;
  onCancel: () => void;
  /** Was eben geschah (eine Person verschoben), für die Live-Region des Dialogs; null leert sie. */
  onNotice: (text: string | null) => void;
};

/** Abstand beim Fokussieren: Sonst läge, was Tab erreicht, unter der festgehaltenen Fußzeile (WCAG 2.4.11). */
const ABOVE_FOOTER = "flex flex-col gap-4 [&_:is(button,input)]:scroll-mb-64";

/**
 * Wer unterschreiben soll und wo: je Person Name und, wenn man will, Adresse, ihre Felder auf den
 * Seiten (ein Klick setzt eins für die gewählte Person), und wie lange die Links gelten. Was fehlt,
 * steht an der Person, und der Fokus geht zur ersten Lücke.
 */
export const RequestForm = ({
  pages,
  imageOf,
  canMail,
  pending,
  failure,
  onSubmit,
  onCancel,
  onNotice,
}: RequestFormProps) => {
  const [signers, setSigners] = useState<SignerDraft[]>([emptySigner()]);
  const [active, setActive] = useState(0);
  const [days, setDays] = useState<Days>(7);
  const [ordered, setOrdered] = useState(false);
  const [mail, setMail] = useState(canMail);
  // Mit einer Person gibt es keine Reihenfolge; kommt wieder eine dazu, ist der Schalter aus.
  if (ordered && signers.length < 2) setOrdered(false);
  const [tried, setTried] = useState(false);
  const id = useId();
  const problems = signers.map(problemOf);
  // Das Formular kommt nach „Neuer Vorgang …“: der Fokus auf den ersten Namen, nicht auf die Seite.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur beim Öffnen des Formulars.
  useEffect(() => {
    document.getElementById(`${id}-name-0`)?.focus();
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const first = problems.findIndex(Boolean);
    if (first < 0) return onSubmit({ signers, days, ordered: ordered && signers.length > 1, mail });
    const problem = problems[first];
    if (problem === "fields") setActive(first);
    document.getElementById(`${id}-${problem === "email" ? "email" : "name"}-${first}`)?.focus();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <p className="m-0 text-sm text-[var(--muted-foreground)]">
        {canMail ? m.signature_request_form_intro_mail() : m.signature_request_form_intro()}
      </p>
      <div className={ABOVE_FOOTER}>
        <SignerRows
          id={id}
          signers={signers}
          problems={tried ? problems : signers.map(() => null)}
          active={active}
          ordered={ordered}
          onActive={setActive}
          onChange={setSigners}
          onNotice={onNotice}
        />
        {canMail && <MailChoice id={id} mail={mail} onMail={setMail} />}
        {signers.length > 1 && (
          <OrderChoice
            id={id}
            ordered={ordered}
            mail={mail}
            onOrdered={(next) => {
              setOrdered(next);
              onNotice(null);
            }}
          />
        )}
        <FieldPlacing
          id={id}
          pages={pages}
          imageOf={imageOf}
          signers={signers}
          active={active}
          onSigners={setSigners}
        />
      </div>
      <FormFooter
        id={id}
        days={days}
        onDays={setDays}
        pending={pending}
        failure={failure}
        onCancel={onCancel}
      />
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.sign_page_level()}</p>
    </form>
  );
};

type FieldPlacingProps = Pick<RequestFormProps, "pages" | "imageOf"> & {
  id: string;
  signers: SignerDraft[];
  /** Für wen ein Klick auf die Seite ein Feld setzt. */
  active: number;
  onSigners: Dispatch<SetStateAction<SignerDraft[]>>;
};

/** Eine Seite des PDFs mit den Feldern aller Personen: setzen, ziehen, entfernen und weiterblättern. */
const FieldPlacing = ({ id, pages, imageOf, signers, active, onSigners }: FieldPlacingProps) => {
  const [page, setPage] = useState(0);
  const place = useRef<HTMLDivElement>(null);
  const focusLater = useFocusLater();
  const shown = pages[page];
  const addField = (point: { x: number; y: number }) => {
    if (!shown) return;
    const field = fieldAt(page, point, shown.width / shown.height);
    onSigners((all) =>
      all.map((signer, at) => (at === active ? { ...signer, fields: [...signer.fields, field] } : signer)),
    );
  };
  return (
    <div ref={place} className="flex flex-col gap-2">
      <PageNavigation
        id={id}
        page={page}
        pages={pages.length}
        onPage={setPage}
        onAddField={() =>
          addField(
            addedFieldPoint(
              signers.flatMap((signer) => signer.fields).filter((field) => field.page === page).length,
            ),
          )
        }
      />
      <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.signature_request_form_place_hint()}</p>
      {shown && (
        <FieldPage
          image={imageOf(page)}
          aspect={shown.width / shown.height}
          page={page}
          fields={placedOn(signers, page, nameOf)}
          active={active}
          onAdd={addField}
          onMove={(placed, dx, dy) =>
            onSigners((all) => changeField(all, placed, (f) => moveField(f, dx, dy)))
          }
          onRemove={(placed) => {
            onSigners((all) => changeField(all, placed, () => null));
            // Der Fokus auf das nächste Feld der Seite, sonst auf „Feld hinzufügen“.
            focusLater(
              () =>
                place.current?.querySelector<HTMLElement>("[data-testid=signature-field]") ??
                document.getElementById(`${id}-add-field`),
            );
          }}
        />
      )}
    </div>
  );
};

type PageNavigationProps = {
  id: string;
  page: number;
  pages: number;
  onPage: (page: number) => void;
  onAddField: () => void;
};

/** Vor und zurück durch die Seiten, und ein Feld ohne Maus: unten rechts, jedes weitere darüber. */
const PageNavigation = ({ id, page, pages, onPage, onAddField }: PageNavigationProps) => (
  <div className="flex flex-wrap items-center gap-2">
    <Button
      variant="ghost"
      aria-label={m.signature_request_form_previous_page()}
      disabled={page === 0}
      onClick={() => onPage(page - 1)}
    >
      <ChevronLeft size={15} />
    </Button>
    <span className="text-sm" aria-live="polite">
      {m.signature_request_form_page({ page: String(page + 1), pages: String(pages) })}
    </span>
    <Button
      variant="ghost"
      aria-label={m.signature_request_form_next_page()}
      disabled={page >= pages - 1}
      onClick={() => onPage(page + 1)}
    >
      <ChevronRight size={15} />
    </Button>
    <span className="flex-1" />
    <Button id={`${id}-add-field`} variant="outline" className={PHONE_WRAPPING} onClick={onAddField}>
      {m.signature_request_form_add_field()}
    </Button>
  </div>
);

type FormFooterProps = {
  id: string;
  days: Days;
  onDays: (days: Days) => void;
  pending: boolean;
  /** Warum der Server ablehnte: über den Knöpfen, damit man es beim Absenden sieht. */
  failure: string | null;
  onCancel: () => void;
};

/**
 * Wie lange die Links gelten, Abbrechen und Absenden: am unteren Rand des Dialogs festgehalten, damit
 * man sie unter einer hohen Seite nicht erst suchen muss.
 */
const FormFooter = ({ id, days, onDays, pending, failure, onCancel }: FormFooterProps) => (
  <div
    data-testid="signature-request-footer"
    className="bottom-0 z-10 -mx-5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--background)] px-5 py-3 [@media(min-height:23rem)]:sticky"
  >
    {failure && (
      <p role="alert" className="m-0 w-full text-sm text-[var(--danger)]">
        {failure}
      </p>
    )}
    <label htmlFor={`${id}-days`} className="text-sm">
      {m.signature_request_form_valid()}
    </label>
    <Select id={`${id}-days`} value={days} onChange={(event) => onDays(Number(event.target.value) as Days)}>
      {INVITE_DAYS.map((value) => (
        <option key={value} value={value}>
          {daysLabel(value)}
        </option>
      ))}
    </Select>
    <span className="flex-1" />
    <Button variant="ghost" onClick={onCancel}>
      {m.common_cancel()}
    </Button>
    <Button type="submit" variant="primary" className={PHONE_WRAPPING} busy={pending}>
      {m.signature_request_form_submit()}
    </Button>
  </div>
);
