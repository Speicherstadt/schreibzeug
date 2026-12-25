import { calculateInPlace, fillsNeighbours } from "./cell-arrays";
import type { CellSheet, SheetCell } from "./cell-engine-types";
import type { CoreEvent, CoreState } from "./core-state";
import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasOpenText, isCellOpen } from "./open-cell";
import { holdsUnsent } from "./session-progress";

/**
 * Ein offenes Feld, das das Speichern nicht schließen soll. Was darin getippt ist, steht noch nicht im
 * Dokument, und bis es verlassen ist, sendet die Engine nichts (cell/api.js _autoSaveInner). Sie nennt die
 * Tabelle so lange geändert (asc_isDocumentModified), auch wenn alles gespeichert ist.
 */
export type OpenInput = {
  isOpen: () => boolean;
  /** Ob sich das Dokument geändert hat, seit es so stand wie in `saved`; der Text im Feld zählt nicht. */
  isChanged: (saved: Position | undefined) => boolean;
  /** Ob die Kopie mit `saved` Text aus einem Feld hat, das inzwischen verlassen ist: Er kann verworfen sein. */
  isLeft: (saved: Position | undefined) => boolean;
  /** Ob im Feld etwas anderes steht als in der Kopie mit `saved`. */
  isTyped: (saved: Position | undefined) => boolean;
  /**
   * Bereitet eine Kopie vor: mit dem Text des Felds, außer `auto`. Er steht dafür im Dokument, bis `back`
   * ihn im selben Schritt wieder herausnimmt; die Person schreibt weiter, als wäre nichts gewesen.
   */
  copying: (auto: boolean) => { position: Position; back: () => void };
  onChange: (listener: () => void) => void;
};

/** Was eine Kopie hat: den letzten Schritt des Dokuments und den letzten im offenen Feld. */
export type Position = { step: unknown; field: unknown; typed: unknown };

const NOTHING = () => {};

/** Der Kopf einer formatierten Tabelle: Dort muss der Text auch in ihrer Liste der Spalten stehen. */
const isTableHead = ({ TableParts }: CellSheet, row: number, col: number): boolean =>
  (TableParts ?? []).some(
    (table) => table.isHeaderRow() && table.Ref.r1 === row && table.Ref.c1 <= col && col <= table.Ref.c2,
  );

/** Was eine Zelle ausmacht (cell/model/Workbook.js Cell); alles andere daran bleibt unberührt. */
const contentOf = ({
  type,
  number,
  text,
  multiText,
  textIndex,
  xfs,
  formulaParsed,
  isDirty,
  isCalc,
}: SheetCell) => ({
  ...{ type, number, text, multiText, textIndex, xfs, formulaParsed, isDirty, isCalc },
  _hasChanged: true,
});

/**
 * Schreibt den Text der offenen Zelle für eine Kopie ins Blatt und gibt zurück, was ihn wieder herausnimmt.
 * Nur der Inhalt dieser einen Zelle, wie die Engine ihn für eine Datenüberprüfung einsetzt (cell/view/
 * WorksheetView.js openCellEditor `temporarySetValue`): ohne Verlauf, Sperre und Ansicht. Verließe man die
 * Zelle dafür oder nähme es mit „Rückgängig“ zurück, änderte sich mehr, von der Schreibmarke bis zur Tabelle
 * darüber. Null, wenn sich der Text so nicht übernehmen lässt: eine angefangene Formel, oder wenn sich
 * damit ändert, wie viele Nachbarzellen eine Formel füllt (cell-arrays.ts).
 */
const putIn = (win: CellWindow, api: CellEngineApi): (() => void) | null => {
  const { AscCommon, AscCommonExcel } = win;
  const { options } = api.wb.cellEditor;
  const { r1: row, c1: col } = options.bbox;
  const sheet = api.wb.getActiveWS();
  const fragments = options.fragments.map((fragment) => fragment.clone());
  for (const fragment of fragments) fragment.initText();
  const text = AscCommonExcel.getFragmentsText(fragments);

  const withoutHistory = (action: () => void) => {
    AscCommon.History.TurnOff();
    try {
      action();
    } finally {
      AscCommon.History.TurnOn();
    }
  };
  /** Rechnet nach, was von der Zelle abhängt. */
  const calculate = () => {
    api.wbModel.dependencyFormulas.addToChangedCell2(sheet.getId(), row, col);
    api.wbModel.sortDependency();
  };
  const before: { content?: object } = {};
  const back = () =>
    withoutHistory(() => {
      sheet._getCell(row, col, (cell) => Object.assign(cell, before.content));
      calculate();
    });

  const setFormula = (cell: SheetCell, formula: string): boolean => {
    const answer = { valid: true };
    cell.setValueForValidation(fragments, formula, (valid) => {
      answer.valid = valid;
    });
    if (answer.valid) cell._adjustCellFormat();
    return answer.valid;
  };
  const setText = (cell: SheetCell): boolean => {
    cell.setValueForValidation(fragments, null, () => {});
    if (text.includes("\n")) cell.setWrap(true);
    return true;
  };
  const accepts = (cell: SheetCell): boolean => {
    // Auch „+A1*2“ wird eine Formel, wenn es eine ergibt (cell/view/WorksheetView.js canConverToFormula).
    const signed = /^[+-]/.test(text) && !/^[+-][\d.,]*$/.test(text);
    const isSet = /^=./s.test(text)
      ? setFormula(cell, text)
      : (signed && setFormula(cell, `=${text}`)) || setText(cell);
    const rule = sheet.getDataValidation(col, row);
    return (
      isSet &&
      !fillsNeighbours(sheet, cell) &&
      (!rule || (rule.allowBlank && !text) || rule.checkValue(cell, sheet))
    );
  };

  if (isTableHead(sheet, row, col)) return null;
  const answer = { accepted: false };
  withoutHistory(() => {
    sheet._getCell(row, col, (cell) => {
      before.content = contentOf(cell);
      if (cell.formulaParsed?.getArrayFormulaRef()) return;
      try {
        answer.accepted = accepts(cell);
      } catch {
        // Ein Fehler darf nicht aus `_getCell` hinaus: Die Engine hielte die Zelle weiter für geladen. Die Kopie
        // geht dann ohne den Text, und er gilt weiter als nicht gespeichert.
      }
    });
    if (!calculateInPlace(api.wbModel, calculate)) answer.accepted = false;
  });
  if (answer.accepted) return back;
  back();
  return null;
};

export const openCell = (win: CellWindow, api: CellEngineApi): OpenInput => {
  const step = () => win.AscCommon.History.Points[win.AscCommon.History.Index];
  /** Die Liste ist für jede geöffnete Zelle eine neue (CellEditorView.js _setOptions). */
  const field = () => (isCellOpen(api) ? api.wb.cellEditor.undoList : null);
  // Mitten in einer Eingabemethode ist der Text noch unterstrichen und nicht fertig.
  const canPutIn = () => hasOpenText(api) && !api.wb.cellEditor.isStartCompositeInput();

  return {
    isOpen: () => isCellOpen(api),
    isChanged: (saved) => api._haveChanges() && step() !== saved?.step,
    isLeft: (saved) => saved?.typed !== undefined && saved.field !== field(),
    isTyped: (saved) => {
      const typed = field();
      return typed !== null && typed.at(-1) !== (typed === saved?.field ? saved.typed : undefined);
    },
    copying: (auto) => {
      const without = { step: step(), field: field(), typed: undefined };
      const back = !auto && canPutIn() ? putIn(win, api) : null;
      if (!back) return { position: without, back: NOTHING };
      return { position: { ...without, typed: field()?.at(-1) }, back };
    },
    onChange: (listener) => {
      // Die Engine meldet nach jeder Taste, ob sich in der Zelle etwas zurücknehmen lässt (_update).
      api.asc_registerCallback("asc_onCanUndoChanged", listener);
      // Sie sagt vor dem Ende, dass die Zelle verlassen ist (CellEditorView.js close).
      api.asc_registerCallback("asc_onEditCell", () => queueMicrotask(listener));
    },
  };
};

/** Eine Kopie samt dem Text des offenen Felds: Er steht im Dokument, während `held` und `file` es lesen. */
export const withOpenInput = <Held, File>(
  copying: OpenInput["copying"] | undefined,
  auto: boolean,
  copy: { held: () => Held; file: () => File },
): { held: () => Held & { position?: Position | undefined }; file: () => File } => {
  const taken: { back?: (() => void) | undefined } = {};
  return {
    held: () => {
      const field = copying?.(auto);
      taken.back = field?.back;
      return { ...copy.held(), position: field?.position };
    },
    file: () => {
      const file = copy.file();
      taken.back?.();
      return file;
    },
  };
};

/** Liest das Dokument mit dem Text des offenen Felds, in einem Schritt. */
export const readWithText = <Result>(input: OpenInput | undefined, read: () => Result): Result => {
  const field = input?.copying(false);
  try {
    return read();
  } finally {
    field?.back();
  }
};

/**
 * Whether there is something to save. The event carries no value in word and slide; web-apps reads the flag on it.
 */
export const followModified = (
  api: { _haveChanges(): boolean; isDocumentModified(): boolean },
  input: OpenInput | undefined,
  store: { get: () => CoreState },
  dispatch: (event: CoreEvent) => void,
) => {
  const last: { position?: Position | undefined; maybe?: Position | undefined } = {};
  const readModified = () => {
    const { session, document } = store.get();
    // Bei offener Zelle sagt die Engine immer, es sei geändert: Dann zählt, was seit der Kopie dazukam.
    const changed = input?.isOpen() ? input.isChanged(last.position) : api.isDocumentModified();
    const undoneUnsent = holdsUnsent(session) && !api._haveChanges();
    const left = [last.position, last.maybe].some((position) => input?.isLeft(position));
    dispatch({ type: "modified", value: changed || undoneUnsent || left });
    const typing = input?.isTyped(last.position) ?? false;
    if (typing !== document.typing) dispatch({ type: "typing", value: typing });
  };
  input?.onChange(readModified);
  const stored = (position: Position | undefined) => {
    last.position = position;
    last.maybe = undefined;
  };
  /** Niemand weiß, ob die Kopie ankam: Hat sie Text aus einem Feld, das dann verlassen wird, ist noch zu speichern. */
  const maybeStored = (position: Position | undefined) => {
    if (position?.typed !== undefined) last.maybe = position;
  };
  return { readModified, stored, maybeStored };
};
