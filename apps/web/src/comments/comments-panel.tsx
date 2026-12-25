import type { Comment, CommentCommands, CommentEntry } from "@schreibzeug/editor-core";
import { ArrowRight, Check, MessageSquare, RotateCcw, Trash2, X } from "lucide-react";
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { formatChanged } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { FOCUS_RING } from "../ui/focus-ring";
import { Textarea } from "../ui/input";
import { useClickFocus } from "../ui/return-focus";
import { focusAfterSend, useFocusAfterRemove } from "./comment-focus";

/** Holt eine neue Meldung ins Bild, etwa bei 200 % Zoom; eine feste Funktion, sonst liefe sie bei jedem Rendern. */
const bringIntoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/** A text field with a send button; Ctrl/⌘+Enter sends, as in most comment boxes. */
const Composer = ({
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
  /** Schickt den Text ab und sagt, ob er angenommen ist; ein abgelehnter bleibt im Feld. */
  onSubmit: (text: string) => boolean;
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
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus whenever the field is asked for again
  useEffect(() => {
    if (autoFocus) field.current?.focus();
    // Ein neuer Aufruf kann eine andere Stelle meinen, für die die Meldung nicht gilt.
    setRefusals(0);
  }, [autoFocus, request]);
  const send = () => {
    if (locked || !text.trim()) return;
    if (!onSubmit(text)) {
      setRefusals(refusals + 1);
      // Nach einem Mausklick ginge der Fokus sonst ins Dokument (ui/return-focus.tsx useClickFocus).
      field.current?.focus();
      return;
    }
    setRefusals(0);
    setText("");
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
        readOnly={locked}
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
        className="self-end"
        onClick={(event) => focusAfterSend(event, field.current)}
      >
        {submit}
      </Button>
    </form>
  );
};

const Entry = ({ entry, textId }: { entry: CommentEntry; textId?: string }) => (
  <div className="flex flex-col gap-0.5">
    <div className="flex items-baseline justify-between gap-2">
      <span className="truncate text-sm font-medium">{entry.author || m.comments_panel_unknown()}</span>
      <span className="shrink-0 text-xs text-[var(--muted-foreground)]">
        {entry.time ? formatChanged(new Date(entry.time).toISOString()) : ""}
      </span>
    </div>
    <p id={textId} className="m-0 text-sm break-words whitespace-pre-wrap">
      {entry.text}
    </p>
  </div>
);

/** What a new comment is on (CommentsPanelProps.target). */
export type CommentTarget = "selection" | "slide" | "cell" | "page";

/** Der Weg zur Stelle, wenn der Kommentar kein Zitat hat: auf Folien und im PDF nie, in Zellen immer. */
const GO_TO_LABELS: Record<CommentTarget, () => string> = {
  selection: m.comments_panel_go_to_place,
  slide: m.comments_panel_go_to_slide,
  cell: m.comments_panel_go_to_place,
  page: m.comments_panel_go_to_page,
};

/** Führt zur Stelle des Kommentars: über sein Zitat oder, ohne Zitat, über einen Knopf mit Pfeil. */
const GoToPlace = ({
  quote,
  target,
  textId,
  onClick,
}: {
  quote: string;
  target: CommentTarget;
  /** Der Text des Kommentars: Auf Folien und im PDF heißen sonst alle Knöpfe gleich. */
  textId: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    aria-describedby={textId}
    onClick={onClick}
    className={`min-h-6 text-left text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] max-sm:min-h-11 ${FOCUS_RING} ${quote ? "truncate border-l-2 border-[var(--docx)] pl-2 italic" : "flex items-center gap-1 self-start rounded-sm"}`}
  >
    {quote || (
      <>
        <ArrowRight size={14} aria-hidden />
        {GO_TO_LABELS[target]()}
      </>
    )}
  </button>
);

const CommentCard = ({
  comment,
  active,
  commands,
  onReplied,
  target,
  readOnly,
  locked,
  onRemove,
}: {
  comment: Comment;
  active: boolean;
  commands: CommentCommands;
  onReplied: (text: string) => void;
  target: CommentTarget;
  readOnly: boolean;
  locked: boolean;
  onRemove: (event: MouseEvent) => void;
}) => {
  const textId = useId();
  const stateId = useId();
  return (
    <article
      data-comment={comment.id}
      aria-current={active || undefined}
      aria-label={m.comments_panel_comment_by({ author: comment.author || m.comments_panel_unknown() })}
      aria-describedby={comment.resolved ? `${stateId} ${textId}` : textId}
      data-active={active}
      data-resolved={comment.resolved}
      className={`flex flex-col gap-3 scroll-my-2 rounded-lg border p-3 ${FOCUS_RING} forced-colors:focus-visible:outline-4 ${active ? "border-[var(--docx)] shadow-sm forced-colors:outline-2 forced-colors:outline-[Highlight]" : "border-[var(--border)]"}`}
    >
      <GoToPlace
        quote={comment.quote?.trim() ?? ""}
        target={target}
        textId={textId}
        onClick={() => commands.select(comment.id)}
      />
      {comment.resolved && (
        <p id={stateId} className="m-0 flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
          <Check size={14} aria-hidden />
          {m.comments_panel_is_resolved()}
        </p>
      )}
      <Entry entry={comment} textId={textId} />
      {comment.replies.map((reply, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Eine Antwort hat keine Kennung, und eine Person kann zwei ohne Datum haben.
        <div key={index} className="border-l border-[var(--border)] pl-3">
          <Entry entry={reply} />
        </div>
      ))}
      {!readOnly && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            aria-label={comment.resolved ? m.comments_panel_reopen() : m.comments_panel_mark_resolved()}
            title={comment.resolved ? m.comments_panel_reopen() : m.comments_panel_resolved()}
            disabled={locked}
            onClick={() => commands.setResolved(comment.id, !comment.resolved)}
          >
            {comment.resolved ? (
              <>
                <RotateCcw size={15} aria-hidden />
                {m.comments_panel_reopen()}
              </>
            ) : (
              <Check size={15} />
            )}
          </Button>
          <Button
            variant="ghost"
            aria-label={m.comments_panel_delete_comment()}
            title={m.common_delete()}
            disabled={locked}
            onClick={(event) => {
              onRemove(event);
              commands.remove(comment.id);
            }}
          >
            <Trash2 size={15} />
          </Button>
        </div>
      )}
      {!readOnly && !comment.resolved && (
        <Composer
          label={m.comments_panel_reply()}
          submit={m.comments_panel_reply()}
          locked={locked}
          onSubmit={(text) => {
            commands.reply(comment.id, text);
            onReplied(text);
            return true;
          }}
        />
      )}
    </article>
  );
};

const COMPOSE_LABELS: Record<CommentTarget, () => string> = {
  selection: m.comments_panel_on_selection,
  slide: m.comments_panel_on_slide,
  cell: m.comments_panel_on_cell,
  page: m.comments_panel_on_page,
};

/** In der Tabelle zeigt die Spalte nur die Kommentare des gezeigten Blatts; andere können welche haben. */
const emptyText = (target: CommentTarget, readOnly: boolean) => {
  if (target === "cell")
    return readOnly ? m.comments_panel_empty_sheet_read_only() : m.comments_panel_empty_sheet();
  return readOnly ? m.comments_panel_empty_read_only() : m.comments_panel_empty();
};

export type CommentsPanelProps = {
  comments: Comment[];
  active: string[];
  commands: CommentCommands | null;
  /** Nur lesen: ohne Antworten, Erledigen, Löschen und neue Kommentare. */
  readOnly: boolean;
  /** The engine failed: nothing can be sent any more, but what was written stays to be copied. */
  locked: boolean;
  /** Show the field for a new comment on the selection, focused. */
  composing: boolean;
  /** Changes whenever a new comment is asked for, so its field gets the focus again. */
  request: number;
  /** What a new comment is on: the selected text, the current slide, the active cell, or the page in view. */
  target?: CommentTarget;
  onComposed: () => void;
  onClose: () => void;
};

/** Warum ein neuer Kommentar abgelehnt ist, wenn die Zelle schon einen hat; null, wenn das erledigt ist. */
const occupiedText = (existing: Comment | undefined): string | null => {
  if (!existing) return null;
  const cell = existing.quote ?? "";
  return existing.resolved
    ? m.comments_panel_cell_taken_resolved({ cell })
    : m.comments_panel_cell_taken({ cell });
};

/** Eine abgeschickte Antwort und wie viele mit demselben Text der Kommentar da schon hatte. */
type SentReply = { text: string; before: number };

const countReplies = ({ replies }: Comment, text: string): number =>
  replies.filter((reply) => reply.text === text.trim()).length;

/**
 * Ob sie im Kommentar steht: Sie kann warten müssen (editor-core comment-wait.ts), und eine abgelehnte, etwa auf
 * einem inzwischen geschützten Blatt, verwirft die Engine ohne Rückmeldung. Ihre Stelle sagt es nicht: Wird
 * inzwischen eine andere zurückgenommen, rückt sie auf.
 */
const hasArrived = (comment: Comment, sent: SentReply | undefined): boolean =>
  sent !== undefined && countReplies(comment, sent.text) > sent.before;

/** The comments of the document beside it, open ones first; the ones at the cursor are marked. */
export const CommentsPanel = ({
  comments,
  active,
  commands,
  readOnly,
  locked,
  composing,
  request,
  target = "selection",
  onComposed,
  onClose,
}: CommentsPanelProps) => {
  /** Der Kommentar, wegen dem ein neuer abgelehnt wurde; er steht dann direkt unter dem Feld. */
  const [occupied, setOccupied] = useState<{ id: string; request: number; reply?: SentReply } | null>(null);
  const isPointedAt = composing && occupied?.request === request;
  const pointedAt = isPointedAt ? comments.find(({ id }) => id === occupied.id) : undefined;
  const isAnswered = pointedAt !== undefined && hasArrived(pointedAt, occupied?.reply);
  const rest = comments.filter((comment) => comment !== pointedAt);
  const ordered = [
    ...(pointedAt ? [pointedAt] : []),
    ...rest.filter((comment) => !comment.resolved),
    ...rest.filter((comment) => comment.resolved),
  ];
  const clickFocus = useClickFocus();
  const { panel, rememberNext } = useFocusAfterRemove(ordered);
  return (
    <aside
      ref={panel}
      {...clickFocus}
      aria-label={m.comments_panel_title()}
      className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] bg-[var(--background)] p-3"
    >
      <header className="flex items-center justify-between">
        <h2 className="m-0 text-sm font-semibold">{m.comments_panel_title()}</h2>
        <Button variant="ghost" data-close-comments aria-label={m.comments_panel_close()} onClick={onClose}>
          <X size={16} />
        </Button>
      </header>
      {composing && commands && !readOnly && (
        <div className="rounded-lg border border-[var(--docx)] p-3">
          <Composer
            label={COMPOSE_LABELS[target]()}
            submit={m.comments_panel_submit()}
            locked={locked}
            autoFocus
            request={request}
            refusal={
              isPointedAt ? occupiedText(isAnswered ? undefined : pointedAt) : m.comments_panel_refused()
            }
            onSubmit={(text) => {
              const isAccepted = commands.add(text) !== null;
              const id = isAccepted ? null : commands.existing();
              setOccupied(id === null ? null : { id, request });
              if (isAccepted) onComposed();
              return isAccepted;
            }}
          />
        </div>
      )}
      {ordered.length === 0 && !composing && (
        <p className="m-0 flex flex-col items-center gap-2 py-10 text-center text-sm text-[var(--muted-foreground)]">
          <MessageSquare size={20} aria-hidden />
          {emptyText(target, readOnly)}
        </p>
      )}
      {commands &&
        ordered.map((comment) => (
          <CommentCard
            key={comment.id}
            comment={comment}
            active={active.includes(comment.id) || comment === pointedAt}
            commands={commands}
            onReplied={(text) => {
              // Steht sie im Kommentar, ist getan, wozu die Meldung auffordert.
              if (isPointedAt && comment === pointedAt && !isAnswered)
                setOccupied({ ...occupied, reply: { text, before: countReplies(comment, text) } });
            }}
            target={target}
            readOnly={readOnly}
            locked={locked}
            onRemove={(event) => rememberNext(comment.id, event)}
          />
        ))}
    </aside>
  );
};
