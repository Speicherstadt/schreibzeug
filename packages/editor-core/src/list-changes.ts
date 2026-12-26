/**
 * Listen, in denen jedes Element einmal steht: die Kommentare einer Folie (#605) und die Folien (#604).
 *
 * Bei Kommentaren überträgt die Engine beim Anlegen und Löschen die Stelle in der Liste und entfernt bei den
 * anderen, was dort gerade steht (common/Drawings/DrawingsChanges.js `private_RemoveInArrayLoad`): Hatten zwei
 * zugleich etwas geändert, war es ein anderer Kommentar. Und sie setzt ein, was schon da ist: Eine Folie, die
 * zwei zugleich verschoben, stand doppelt da, denn Verschieben ist Herausnehmen und Einsetzen. Hier zählt das
 * Element selbst.
 *
 * Wie bei den Antworten (comment-changes.ts) kommt eine Änderung von anderen unter die eigenen, die noch nicht
 * gesendet sind; so führen alle dieselben Schritte in der Reihenfolge des Relays aus.
 */

type Item = object;

/**
 * common/editorscommon.js `CContentChanges`: Zu einer eigenen Änderung (`m_pData.Data`) die Stellen, die beim
 * Senden gelten; `false` geht nicht mit. Die Engine führt sie nur für Änderungen mit `IsContentChange`.
 */
type PlacesToSend = {
  m_aChanges: { m_pData: { Data: unknown }; m_aPositions: (number | false)[] }[];
};

/** common/Drawings/DrawingsChanges.js `CChangesDrawingsContent`; `Load` spielt die Änderungen anderer ein. */
export type ListChange = {
  Type: number;
  Class: { m_oContentChanges?: PlacesToSend };
  Items: Item[];
  Pos: number;
  /** Ob `PosArray` gilt statt `Pos`, das dann überholt ist: bei allem, was von anderen kommt. */
  UseArray: boolean;
  PosArray: (number | false)[];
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

/** Was schon da ist, bleibt, wo es ist: Löschten es zwei, holt das erste „Rückgängig“ es zurück. */
const withAt = (list: Item[], items: Item[], place: number): Item[] => [
  ...list.slice(0, place),
  ...without(items, list),
  ...list.slice(place),
];

/** Das nächste dahinter, das noch da ist und nicht selbst gerade seinen Platz wechselt. */
const behindOf = (behind: Item[] | undefined, moving: Item[], list: Item[]): Item | undefined =>
  behind?.find((item) => !moving.includes(item) && list.includes(item));

const placeOf = ({ UseArray, PosArray, Pos }: ListChange): number => (UseArray ? PosArray[0] || 0 : Pos);

const placesToSend = (own: ListChange): (number | false)[] | undefined =>
  own.Class.m_oContentChanges?.m_aChanges.find(({ m_pData }) => m_pData.Data === own)?.m_aPositions;

/** Wie Schritte auf die Liste wirken, eigene wie die von anderen. */
const createSteps = () => {
  /** Wo ein Löschen das Element zuletzt fand; `null`, wenn es schon fehlte. */
  const removedAt = new WeakMap<ListChange, number | null>();

  const applied = (list: Item[], step: ListChange): Item[] => {
    if (step.IsAdd()) return withAt(list, step.Items, placeOf(step));
    const place = list.findIndex((item) => step.Items.includes(item));
    removedAt.set(step, place < 0 ? null : place);
    return without(list, step.Items);
  };
  const takenBack = (list: Item[], step: ListChange): Item[] => {
    if (step.IsAdd()) return without(list, step.Items);
    const place = removedAt.get(step);
    return place === null ? list : withAt(list, step.Items, place ?? placeOf(step));
  };

  /**
   * Ein eigener Schritt auf dem neuen Stand. `next` steht danach, wie bisher, hinter dem Eingesetzten; gesendet
   * wird die Stelle, die sich daraus ergibt. Kommentare senden die alte, also gilt sie auch hier.
   */
  const appliedAgain = (list: Item[], own: ListChange, next: Item | undefined): Item[] => {
    const places = placesToSend(own);
    if (!places) return applied(list, own);
    if (!own.IsAdd()) {
      const removed = applied(list, own);
      places[0] = removedAt.get(own) ?? false;
      return removed;
    }
    const others = without(list, own.Items);
    const place = next ? others.indexOf(next) : others.length;
    places[0] = place;
    return withAt(others, own.Items, place);
  };

  /** Eine Änderung von anderen unter den eigenen. */
  const appliedBelow = (list: Item[], step: ListChange, own: ListChange[]): Item[] => {
    const base = own.reduceRight(
      ({ now, behind }, mine) => ({
        now: takenBack(now, mine),
        behind: [now.slice(now.findIndex((item) => mine.Items.includes(item)) + 1), ...behind],
      }),
      { now: list, behind: [] as Item[][] },
    );
    return own.reduce(
      (now, mine, index) => {
        const next = behindOf(base.behind[index], [...step.Items, ...mine.Items], now);
        return appliedAgain(now, mine, next);
      },
      applied(base.now, step),
    );
  };

  return { applied, takenBack, appliedBelow };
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
  const { applied, takenBack, appliedBelow } = createSteps();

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
    return appliedBelow(list, step, own);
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

/** common/Drawings/DrawingsChanges.js `CChangesDrawingsContentPresentation`, auch für die Formen einer Folie. */
type SlideChange = ListChange & {
  ConvertToSimpleActions(): { Pos: number | false }[];
};

/** Der Teil von `AscDFH` (common/HistoryCommon.js) für die Folien der Präsentation. */
export type SlideListWindow = {
  AscDFH: {
    CChangesDrawingsContentPresentation: { prototype: SlideChange };
    historyitem_Presentation_AddSlide: number;
    historyitem_Presentation_RemoveSlide: number;
  };
};

/** Präsentation: Folien anlegen, löschen und verschieben. */
export const mergeSlideLists = ({ AscDFH }: SlideListWindow): void => {
  const change = AscDFH.CChangesDrawingsContentPresentation.prototype;
  const types = [AscDFH.historyitem_Presentation_AddSlide, AscDFH.historyitem_Presentation_RemoveSlide];
  mergeListChanges(change, types, () => {});
  // Hatte jemand anderes die Folie schon gelöscht, nahm das eigene Verschieben sie nicht heraus. „Rückgängig“
  // setzte sie sonst trotzdem wieder ein, ganz vorn (common/collaborativeHistory.js GetReverseOwnChanges).
  const { ConvertToSimpleActions: convert } = change;
  change.ConvertToSimpleActions = function () {
    const actions = convert.call(this);
    return types.includes(this.Type) ? actions.filter(({ Pos }) => Pos !== false) : actions;
  };
};
