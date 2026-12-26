import { useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Textarea } from "../ui/input";
import { focusAfterSend } from "./comment-focus";

/** Holt eine neue Meldung ins Bild, etwa bei 200 % Zoom; eine feste Funktion, sonst liefe sie bei jedem Rendern. */
const bringIntoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/** A text field with a send button; Ctrl/⌘+Enter sends, as in most comment boxes. */
export const Composer = ({
  label,
  submit,
  onSubmit,
  refusal = m.comments_panel_refused(),
  locked,
  autoFocus = false,
  request = 0,
}: {
  label: string;
  submit: string;
  /** Schickt den Text ab und sagt, ob er angenommen ist, sofort oder später; ein abgelehnter bleibt im Feld. */
  onSubmit: (text: string) => boolean | Promise<boolean>;
  /** Was nach einer Ablehnung unter dem Feld steht; null, wenn ihr Grund weggefallen ist. */
  refusal?: string | null;
  locked: boolean;
  autoFocus?: boolean;
  /** Changes whenever the field is asked for, also while it is open; with `autoFocus` it gets the focus. */
  request?: number;
}) => {
  const [text, setText] = useState("");
  /** Wie oft der Text hintereinander abgelehnt wurde, damit die Meldung jedes Mal vorgelesen wird. */
  const [refusals, setRefusals] = useState(0);
  /** Zu zweit wartet ein neuer Kommentar, bis der Absatz frei ist (editor-core comment-lock.ts). */
  const [waiting, setWaiting] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus whenever the field is asked for again
  useEffect(() => {
    if (autoFocus) field.current?.focus();
    // Ein neuer Aufruf kann eine andere Stelle meinen, für die die Meldung nicht gilt.
    setRefusals(0);
  }, [autoFocus, request]);
  const settle = (isAccepted: boolean) => {
    if (isAccepted) setText("");
    setRefusals(isAccepted ? 0 : refusals + 1);
  };
  const send = () => {
    if (locked || waiting || !text.trim()) return;
    const sent = onSubmit(text);
    if (typeof sent === "boolean") {
      settle(sent);
      // Nach einem Mausklick ginge der Fokus sonst ins Dokument (ui/return-focus.tsx useClickFocus).
      if (!sent) field.current?.focus();
      return;
    }
    setRefusals(0);
    setWaiting(true);
    void sent
      .catch(() => false)
      .then((isAccepted) => {
        setWaiting(false);
        settle(isAccepted);
      });
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Textarea
        ref={field}
        aria-label={label}
        placeholder={label}
        value={text}
        readOnly={locked || waiting}
        rows={2}
        onChange={(event) => {
          setText(event.target.value);
          setRefusals(0);
        }}
        onKeyDown={(event) => {
          if (!event.repeat && event.key === "Enter" && (event.ctrlKey || event.metaKey)) send();
        }}
        className="resize-none"
      />
      {refusals > 0 && refusal !== null && !locked && (
        <p key={refusals} ref={bringIntoView} role="alert" className="m-0 text-sm text-[var(--danger)]">
          {refusal}
        </p>
      )}
      <Button
        variant="primary"
        type="submit"
        disabled={locked || !text.trim()}
        busy={waiting}
        className="self-end"
        onClick={(event) => focusAfterSend(event, field.current)}
      >
        {submit}
      </Button>
    </form>
  );
};
