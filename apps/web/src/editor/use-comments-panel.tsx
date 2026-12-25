import type { Comment, CommentCommands } from "@schreibzeug/editor-core";
import { MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { CommentsPanel, type CommentTarget } from "../comments/comments-panel";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { useReturnFocus } from "../ui/return-focus";

type CommentsSource = { comments: CommentCommands; resize: () => void };

type CommentsView = { comments: Comment[]; activeComments: string[] };

/**
 * The comments beside a document: the header button with the number of open comments, and the
 * panel, closed, open, or open with the field for a new comment. Someone who may only look reads
 * the comments without answering. After the engine failed or access ended (`locked`) everything stays to be read and
 * copied, a comment begun too, but nothing is sent.
 */
export const useCommentsPanel = (
  editor: CommentsSource | null,
  state: CommentsView,
  readOnly: boolean,
  locked: boolean,
  target: CommentTarget = "selection",
) => {
  const [mode, setMode] = useState<"closed" | "open" | "composing">("closed");
  const [request, setRequest] = useState(0);
  // Das Feld für einen neuen Kommentar und die Spalte verschwinden mit dem Fokus darin.
  useReturnFocus(mode === "composing");
  useReturnFocus(mode !== "closed");
  const compose = () => {
    setMode("composing");
    setRequest((count) => count + 1);
  };
  const open = state.comments.filter((comment) => !comment.resolved).length;
  const toggle = () => setMode(mode === "closed" ? "open" : "closed");

  // The engine measures its frame only on resize; the panel takes width from it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the panel opens or closes
  useEffect(() => {
    editor?.resize();
  }, [editor, mode === "closed"]);

  const button = (
    <Button
      variant="toggle"
      aria-label={m.use_comments_panel_label()}
      aria-pressed={mode !== "closed"}
      disabled={!editor}
      onClick={toggle}
    >
      <MessageSquare size={16} />
      {open > 0 && <span className="text-xs tabular-nums">{open}</span>}
    </Button>
  );

  const panel =
    mode === "closed" ? null : (
      <CommentsPanel
        comments={state.comments}
        active={state.activeComments}
        commands={editor?.comments ?? null}
        readOnly={readOnly}
        composing={mode === "composing"}
        locked={locked}
        request={request}
        target={target}
        onComposed={() => setMode("open")}
        onClose={() => setMode("closed")}
      />
    );

  return { isOpen: mode !== "closed", compose, toggle, button, panel };
};
