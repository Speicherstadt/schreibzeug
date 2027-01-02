import type { CommentCommands } from "./comments";
import type { CellEngineApi } from "./engine-types";
import type { Comment } from "./state";

/**
 * Erledigte Kommentare markiert die Engine in ihren Zellen nicht, und zu dem, was sie nicht markiert,
 * springt sie auch nicht (cell/model/CellComment.js selectComment, _checkHidden). Für den Sprung zeigt
 * sie sie kurz. Nur für sie: `asc_showComments` zeichnet das Blatt neu, und die Zelle, die
 * `selectComment` eingefärbt hat, verlöre ihre Farbe (cell/view/WorkbookView.js showComments).
 */
export const selectingResolved = (
  api: Pick<CellEngineApi, "asc_showComments">,
  getComments: () => Comment[],
  commands: CommentCommands,
): CommentCommands => ({
  ...commands,
  select: (id) => {
    if (!getComments().find((comment) => comment.id === id)?.resolved) return commands.select(id);
    api.asc_showComments(true);
    commands.select(id);
    api.asc_showComments(false);
  },
});
