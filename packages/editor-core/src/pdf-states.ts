import type { PdfAnnotationInfo, PdfAnswer, PdfWindow } from "./pdf-types";

/** Unter diesem Namen merkt sich die Notiz in der Datei (`OMetadata`), welchen Status sie schon kennt. */
const KNOWN = "statusBekanntBis";

/** Der Zeitpunkt des jüngsten Status, den Schreibzeug übertrumpft hat; -1 ohne einen. */
const knownUntil = (meta: string | undefined): number => {
  const known = meta === undefined ? undefined : JSON.parse(meta)?.[KNOWN];
  return typeof known === "number" ? known : -1;
};

/**
 * Zeigt den Status, den ein anderes Programm einer Notiz gegeben hat (#518). In der Datei ist jeder eine
 * eigene Textanmerkung, die auf die Notiz verweist oder auf den vorigen (ISO 32000-1, 12.5.6.3). Die
 * Engine übergeht sie und liest nur einen Status an der Notiz selbst (pdf/src/document.js
 * private_AddAnnotsByInfo, pdf/src/annotations/text.js GetAscCommentData). Es gilt der jüngste, egal von
 * wem; ohne Datum ist er älter als jeder mit.
 *
 * „Erledigt“ und „Wieder öffnen“ schreibt die Engine an die Notiz, ohne deren Datum zu ändern. Damit sie
 * den fremden Status übertrumpfen, ein späterer aber wieder gilt, merkt sich die Notiz dessen Zeitpunkt.
 * Vor `readForeignReplies` aufzurufen: Das legt die Angaben so vor, dass sie hier zu lesen sind.
 */
export const readForeignStates = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const { Text } = AscPDF.ANNOTATIONS_TYPES;
  const { Review } = AscPDF.TEXT_ANNOT_STATE_MODEL;
  const { Accepted, Completed } = AscPDF.TEXT_ANNOT_STATE;
  const isStatus = (info: PdfAnnotationInfo) =>
    info.type === Text && info.StateModel === Review && info.RefTo != null;
  const timeOf = (info: PdfAnnotationInfo) =>
    AscPDF.ParsePDFDate(info.LastModified ?? info.CreationDate)?.getTime() || 0;

  /** Zu jeder Notiz der jüngste Status; bei gleichem Zeitpunkt der spätere in der Datei. */
  const latestStates = (infos: PdfAnnotationInfo[]) => {
    const byIndex = new Map(infos.map((info) => [info.AP.i, info]));
    const latest = new Map<PdfAnnotationInfo, { state: number | undefined; time: number }>();
    for (const status of infos.filter(isStatus)) {
      // Verweisen Status im Kreis aufeinander, gehören sie zu keiner Notiz.
      const passed = new Set<PdfAnnotationInfo>();
      let note: PdfAnnotationInfo | undefined = status;
      while (note && isStatus(note) && !passed.has(note)) {
        passed.add(note);
        note = byIndex.get(note.RefTo as number);
      }
      const time = timeOf(status);
      if (note?.type !== Text || note.RefTo != null || time < (latest.get(note)?.time ?? 0)) continue;
      latest.set(note, { state: status.State, time });
    }
    return latest;
  };

  const foreign = new WeakMap<PdfAnswer, number>();
  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    const latest = latestStates(infos);
    const withState = (info: PdfAnnotationInfo) => {
      const status = latest.get(info);
      return status && status.time > knownUntil(info.meta) ? { ...info, State: status.state } : info;
    };
    const notes = add.call(this, infos.map(withState), firstPage);
    const times = new Map([...latest].map(([info, { time }]) => [info.AP.i, time]));
    for (const note of notes) {
      const time = times.get(note.GetApIdx() ?? -1);
      if (time !== undefined) foreign.set(note, time);
    }
    return notes;
  };

  const note = AscPDF.CAnnotationText.prototype;
  const setState = note.SetState;
  note.SetState = function (state) {
    const isResolved = () => [Accepted, Completed].includes(this.GetState() ?? -1);
    const before = isResolved();
    setState.call(this, state);
    const time = foreign.get(this);
    if (time !== undefined && isResolved() !== before) this.SetMeta({ ...this.GetMeta(), [KNOWN]: time });
  };
};
