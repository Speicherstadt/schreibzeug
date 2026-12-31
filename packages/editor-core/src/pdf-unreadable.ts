import { keepHistory } from "./pdf-copy";
import type { PdfAnnotationInfo } from "./pdf-note-types";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** Ohne diese Angaben gäbe es keine Anmerkung an ihrem Platz, die man speichern kann. */
const NEEDED = ["type", "page", "rect", "AP"];

/** Woran die Engine bekanntlich scheitert; zuerst versucht, damit es bei wenigen Leseversuchen bleibt. */
const SUSPECTS = ["LE", "A"];

/**
 * Bei so vielen Anmerkungen wird es noch einmal versucht. Eine kleine Datei kann Zehntausende davon enthalten, und
 * der Tab stünde sekundenlang. Eine Zahl und keine Zeit: Alle, die die Datei öffnen, müssen gleich oft lesen, sonst
 * haben die Anmerkungen nicht bei allen dieselben Kennungen.
 */
export const MOST_REREAD = 1000;

/**
 * Lässt von einer Anmerkung aus der Datei nur die eine Angabe weg, an der die Engine scheitert (#554). Sie
 * liest alle Anmerkungen nacheinander und hört beim ersten Fehler ganz auf (pdf/src/document.js
 * private_AddAnnotsByInfo): Dann fehlen auch alle anderen Kommentare. Bekannt sind Linienenden (`LE`) am
 * Vieleck, das es in ISO 32000-1 so nicht gibt (Tabelle 178; ReadAnnotFromJSON ruft SetLineStart trotzdem
 * auf), und ein Link auf eine Seite, die fehlt (pdf/src/annotations/link.js SetActions); an manchen solchen Links
 * scheitert sie schon vorher, wenn sie die Anmerkungen aus der Datei holt, und die Liste bleibt leer. Bricht sie
 * ab, während der Verlauf aus ist, bliebe er aus, und nichts würde mehr gespeichert oder übertragen (pdf-copy.ts).
 */
export const skipUnreadableDetails = (win: PdfWindow): void => {
  const { AscPDF } = win;
  const read = AscPDF.ReadAnnotFromJSON;
  const reread = new Set<PdfAnnotationInfo>();
  const attempt = (info: PdfAnnotationInfo, doc: unknown) => {
    const restoreHistory = keepHistory(win);
    try {
      return { annotation: read(info, doc) };
    } catch (error) {
      restoreHistory();
      return { error };
    }
  };
  AscPDF.ReadAnnotFromJSON = (info, doc) => {
    const whole = attempt(info, doc);
    if (!("error" in whole)) return whole.annotation;
    if (reread.size >= MOST_REREAD) throw whole.error;
    reread.add(info);
    const details = Object.keys(info).filter((key) => !NEEDED.includes(key));
    const suspects = SUSPECTS.filter((key) => details.includes(key));
    for (const detail of new Set([...suspects, ...details])) {
      const rest = attempt({ ...info, [detail]: undefined }, doc);
      if (!("error" in rest)) return rest.annotation;
    }
    throw whole.error;
  };
};

/**
 * Liest auch einen Stempel ohne Aussehen, den die Engine nachzeichnen will (`isOO` in `OMetadata`), aber nicht
 * kann (pdf/src/document.js CreateStampRender): weil sie den Namen nicht kennt oder die Liste ihrer Stempel
 * nicht geladen hat (pdf/api.js loadStampsJSON). Er bleibt dann leer und gilt als Stempel mit Aussehen aus der
 * Datei: Sonst schriebe die Engine ihn beim nächsten Speichern mit leerem Aussehen (pdf/src/annotations/base.js
 * IsNeedWriteOnSave), und niemand zeichnete ihn mehr. Hier und nicht mit einem zweiten
 * Leseversuch: Jeder verschiebt die Kennungen der folgenden Anmerkungen, und lädt die Liste nur bei einer von
 * zwei Personen, kämen Antworten bei der anderen nicht an.
 */
export const readStampsWithoutDrawing = (win: PdfWindow): void => {
  const pdf = win.AscPDF.CPDFDoc.prototype;
  const stamps = win.AscPDF.CAnnotationStamp.prototype;
  const setDrawing = stamps.SetRenderStructure;
  stamps.SetRenderStructure = function (drawing) {
    setDrawing.call(this, drawing);
    // Gilt nur beim Einlesen, danach lässt die Engine es sein (pdf/src/annotations/stamp.js SetDrawFromStream).
    if (!drawing) this.SetDrawFromStream(true);
  };
  const draw = pdf.CreateStampRender;
  pdf.CreateStampRender = function (...stamp) {
    const restoreHistory = keepHistory(win);
    try {
      return draw.apply(this, stamp) ?? { m_aStack: [] };
    } catch {
      restoreHistory();
      return { m_aStack: [] };
    }
  };
};

/** Die Anmerkungen der Datei, die in das Dokument eines Fensters kamen, beim Öffnen und beim Anhängen, je Nummer. */
const readInto = new WeakMap<PdfWindow["AscPDF"], Map<number, PdfAnnotationInfo>>();

const rememberRead = ({ AscPDF }: PdfWindow): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    const added = add.call(this, infos, firstPage);
    // Erst jetzt: Was nicht ins Dokument kam, hielte die Engine beim Speichern für gelöscht.
    const before = readInto.get(AscPDF) ?? [];
    readInto.set(AscPDF, new Map([...before, ...infos.map((info) => [info.AP.i, info] as const)]));
    return added;
  };
};

/** Liest die Anmerkungen einer Datei, auch wenn die Engine an einer scheitert; als Letztes umhüllt (#554). */
export const readDespiteUnreadable = (win: PdfWindow): void => {
  skipUnreadableDetails(win);
  readStampsWithoutDrawing(win);
  rememberRead(win);
};

/**
 * Lässt Signaturfelder beim Speichern, wie sie in der Datei stehen (#726). Die Engine schreibt jedes Feld ohne Aussehen
 * neu (pdf/src/forms/base/base.js IsNeedWriteOnSave, pdf/src/viewer.js Save), und jedes, das seinen Namen mit einem
 * anderen teilt, auch für ein eigenes PDF (pdf/src/document.js private_AddFormsByInfo, viewer.js SaveForSplit). Nur dem
 * Signaturfeld fehlt dafür `WriteToBinary` (pdf/src/forms/signature.js), und das Speichern bräche ab.
 */
const keepSignatureFields = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  AscPDF.CSignatureField.prototype.WriteToBinary = () => {};
};

/**
 * Speichert auch, wenn die Engine die Anmerkungen der Datei dabei nicht noch einmal lesen kann. Sie vergleicht sie
 * mit dem Dokument, um die gelöschten zu finden (pdf/src/viewer.js Save, SaveForSplit). An einem Link auf eine Seite,
 * die fehlt, kann das scheitern, obwohl es beim Öffnen ging, und dann ließe sich gar nichts mehr speichern. Es gilt
 * dann, was schon gelesen ist. Nur beim Speichern: Beim Anhängen gälten die neuen Anmerkungen sonst als gelöscht
 * (pdf/src/document.js MergePagesBinary). Was jemand anderes angehängt hat, kommt hier nicht durch
 * private_AddAnnotsByInfo; eine Löschung dort geht in diesem Fall nicht in die Datei.
 */
export const saveDespiteUnreadable = ({ AscPDF }: PdfWindow, api: PdfEngineApi): void => {
  keepSignatureFields({ AscPDF });
  const renderer = api.getDocumentRenderer();
  const withRead =
    <T>(save: () => T) =>
    (): T => {
      const { nativeFile } = renderer.file;
      const read = nativeFile.getAnnotationsInfo;
      nativeFile.getAnnotationsInfo = () => {
        try {
          return read.call(nativeFile);
        } catch (error) {
          const known = readInto.get(AscPDF);
          if (!known) throw error;
          return [...known.values()];
        }
      };
      try {
        return save.call(renderer);
      } finally {
        nativeFile.getAnnotationsInfo = read;
      }
    };
  renderer.Save = withRead(renderer.Save);
  renderer.SaveForSplit = withRead(renderer.SaveForSplit);
};
