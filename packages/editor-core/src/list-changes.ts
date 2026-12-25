/**
 * Listen, in denen jedes Element einmal steht: die Kommentare einer Folie (#605). Die Engine überträgt beim
 * Anlegen und Löschen die Stelle in der Liste und entfernt bei den anderen, was dort gerade steht
 * (common/Drawings/DrawingsChanges.js `private_RemoveInArrayLoad`): Hatten zwei zugleich etwas geändert, war es
 * ein anderer Kommentar. Hier zählt das Element selbst.
 *
 * Wie bei den Antworten (comment-changes.ts) kommt eine Änderung von anderen unter die eigenen, die noch nicht
 * gesendet sind; so führen alle dieselben Schritte in der Reihenfolge des Relays aus.
 */

type Item = object;

/** common/Drawings/DrawingsChanges.js `CChangesDrawingsContent`; `Load` spielt die Änderungen anderer ein. */
export type ListChange = {
  Type: number;
  Class: object;
  Items: Item[];
  Pos: number;
  IsAdd(): boolean;
  Load(): void;
  Undo(): void;
  Redo(): void;
  RefreshRecalcData(): void;
  /** Ob die Änderung von anderen neben einer eigenen, noch nicht gesendeten gilt. */
  Merge(own: ListChange): boolean;
  private_GetChangedArray(): Item[] | null;
};

const without = (list: Item[], items: Item[]): Item[] => list.filter((item) => !items.includes(item));

const withAt = (list: Item[], items: Item[], place: number): Item[] => {
  const others = without(list, items);
  return [...others.slice(0, place), ...items, ...others.slice(place)];
};

/** `onSet` läuft nach jeder Änderung und bekommt sie mit der Liste, wie sie jetzt ist. */
export const mergeListChanges = <C extends ListChange>(
  change: C,
  types: number[],
  onSet: (change: C, list: Item[]) => void,
): void => {
  /** Zu einer Änderung von anderen die eigenen an derselben Liste, die noch nicht gesendet sind. */
  const unsent = new WeakMap<ListChange, ListChange[]>();
  /** Die eigenen, die gerade zurückgenommen sind; die Engine nennt sie trotzdem (comment-changes.ts). */
  const undone = new WeakSet<ListChange>();
  /** Wo ein Löschen das Element zuletzt fand; `null`, wenn es schon fehlte. */
  const removedAt = new WeakMap<ListChange, number | null>();

  const applied = (list: Item[], step: ListChange): Item[] => {
    if (step.IsAdd()) return withAt(list, step.Items, step.Pos);
    const place = list.findIndex((item) => step.Items.includes(item));
    removedAt.set(step, place < 0 ? null : place);
    return without(list, step.Items);
  };
  const takenBack = (list: Item[], step: ListChange): Item[] => {
    if (step.IsAdd()) return without(list, step.Items);
    const place = removedAt.get(step);
    return place === null ? list : withAt(list, step.Items, place ?? step.Pos);
  };

  const { Merge: merge } = change;
  change.Merge = function (own) {
    if (types.includes(this.Type) && types.includes(own.Type) && this.Class === own.Class && !undone.has(own))
      unsent.set(this, [...(unsent.get(this) ?? []), own]);
    return merge.call(this, own);
  };

  const override = (method: "Load" | "Undo" | "Redo", next: (list: Item[], step: ListChange) => Item[]) => {
    const run = change[method];
    change[method] = function (this: C, ...args: []) {
      const list = types.includes(this.Type) ? this.private_GetChangedArray() : null;
      if (!list) return run.apply(this, args);
      list.splice(0, list.length, ...next([...list], this));
      onSet(this, list);
    };
  };
  override("Load", (list, step) => {
    const own = unsent.get(step) ?? [];
    unsent.delete(step);
    return own.reduce(applied, applied(own.reduceRight(takenBack, list), step));
  });
  override("Undo", (list, step) => {
    undone.add(step);
    return takenBack(list, step);
  });
  override("Redo", (list, step) => {
    undone.delete(step);
    return applied(list, step);
  });
};

/** slide/Editor/Format/Slide.js `CChangesDrawingsContentComments` */
type SlideCommentChange = ListChange & { addToInterface(): void; removeFromInterface(): void };

/** Der Teil von `AscDFH` (common/HistoryCommon.js) für die Kommentare einer Folie. */
export type SlideCommentWindow = {
  AscDFH: {
    CChangesDrawingsContentComments: { prototype: SlideCommentChange };
    historyitem_SlideCommentsAddComment: number;
    historyitem_SlideCommentsRemoveComment: number;
  };
};

/** Präsentation: Kommentare einer Folie anlegen und löschen; ihre Antworten regelt comment-changes.ts. */
export const mergeSlideCommentLists = ({ AscDFH }: SlideCommentWindow): void =>
  mergeListChanges(
    AscDFH.CChangesDrawingsContentComments.prototype,
    [AscDFH.historyitem_SlideCommentsAddComment, AscDFH.historyitem_SlideCommentsRemoveComment],
    (change, list) => {
      change.RefreshRecalcData();
      // Ein Kommentar von anderen, den man selbst schon wieder gelöscht hat, bleibt auch in der Spalte weg.
      if (change.Items.some((comment) => list.includes(comment))) change.addToInterface();
      else change.removeFromInterface();
    },
  );
