import type { Comment, CommentCommands, CommentEntry } from "@schreibzeug/editor-core";
import { Check, MessageSquare, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatChanged } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Textarea } from "../ui/input";
import { useClickFocus } from "../ui/return-focus";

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
      <Button variant="primary" type="submit" disabled={locked || !text.trim()} className="self-end">
        {submit}
      </Button>
    </form>
  );
};

const Entry = ({ entry }: { entry: CommentEntry }) => (
  <div className="flex flex-col gap-0.5">
    <div className="flex items-baseline justify-between gap-2">
      <span className="truncate text-sm font-medium">{entry.author || m.comments_panel_unknown()}</span>
      <span className="shrink-0 text-xs text-[var(--muted-foreground)]">
        {entry.time ? formatChanged(new Date(entry.time).toISOString()) : ""}
      </span>
    </div>
    <p className="m-0 text-sm break-words whitespace-pre-wrap">{entry.text}</p>
  </div>
);

const CommentCard = ({
  comment,
  active,
  commands,
  readOnly,
  locked,
}: {
  comment: Comment;
  active: boolean;
  commands: CommentCommands;
  readOnly: boolean;
  locked: boolean;
}) => (
  <article
    aria-label={m.comments_panel_comment_by({ author: comment.author || m.comments_panel_unknown() })}
    data-active={active}
    data-resolved={comment.resolved}
    className={`flex flex-col gap-3 rounded-lg border p-3 ${active ? "border-[var(--docx)] shadow-sm forced-colors:outline-2 forced-colors:outline-[Highlight]" : "border-[var(--border)]"}`}
  >
    {comment.quote && (
      <button
        type="button"
        onClick={() => commands.select(comment.id)}
        className="truncate border-l-2 border-[var(--docx)] pl-2 text-left text-xs text-[var(--muted-foreground)] italic hover:text-[var(--foreground)]"
      >
        {comment.quote}
      </button>
    )}
    {comment.resolved && (
      <p className="m-0 flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
        <Check size={14} aria-hidden />
        {m.comments_panel_is_resolved()}
      </p>
    )}
    <Entry entry={comment} />
    {comment.replies.map((reply) => (
      <div key={`${reply.time}-${reply.authorId}`} className="border-l border-[var(--border)] pl-3">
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
          {comment.resolved ? <RotateCcw size={15} /> : <Check size={15} />}
        </Button>
        <Button
          variant="ghost"
          aria-label={m.comments_panel_delete_comment()}
          title={m.common_delete()}
          disabled={locked}
          onClick={() => commands.remove(comment.id)}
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
          return true;
        }}
      />
    )}
  </article>
);

/** What a new comment is on (CommentsPanelProps.target). */
export type CommentTarget = "selection" | "slide" | "cell" | "page";

const COMPOSE_LABELS: Record<CommentTarget, () => string> = {
  selection: m.comments_panel_on_selection,
  slide: m.comments_panel_on_slide,
  cell: m.comments_panel_on_cell,
  page: m.comments_panel_on_page,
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

/** Warum ein neuer Kommentar abgelehnt ist, wenn die Zelle schon einen hat; null, wenn der inzwischen weg ist. */
const occupiedText = (existing: Comment | undefined): string | null => {
  if (!existing) return null;
  const cell = existing.quote ?? "";
  return existing.resolved
    ? m.comments_panel_cell_taken_resolved({ cell })
    : m.comments_panel_cell_taken({ cell });
};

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
  const [occupied, setOccupied] = useState<{ id: string; request: number } | null>(null);
  const isPointedAt = composing && occupied?.request === request;
  const pointedAt = isPointedAt ? comments.find(({ id }) => id === occupied.id) : undefined;
  const rest = comments.filter((comment) => comment !== pointedAt);
  const ordered = [
    ...(pointedAt ? [pointedAt] : []),
    ...rest.filter((comment) => !comment.resolved),
    ...rest.filter((comment) => comment.resolved),
  ];
  const clickFocus = useClickFocus();
  return (
    <aside
      {...clickFocus}
      aria-label={m.comments_panel_title()}
      className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] bg-[var(--background)] p-3"
    >
      <header className="flex items-center justify-between">
        <h2 className="m-0 text-sm font-semibold">{m.comments_panel_title()}</h2>
        <Button variant="ghost" aria-label={m.comments_panel_close()} onClick={onClose}>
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
            refusal={isPointedAt ? occupiedText(pointedAt) : m.comments_panel_refused()}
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
          {readOnly ? m.comments_panel_empty_read_only() : m.comments_panel_empty()}
        </p>
      )}
      {commands &&
        ordered.map((comment) => (
          <CommentCard
            key={comment.id}
            comment={comment}
            active={active.includes(comment.id) || comment === pointedAt}
            commands={commands}
            readOnly={readOnly}
            locked={locked}
          />
        ))}
    </aside>
  );
};
