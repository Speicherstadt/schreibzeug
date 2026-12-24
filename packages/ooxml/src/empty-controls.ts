/*
 * LibreOffice (24.2 geprüft) öffnet eine .docx nicht, in der nach einem Inhaltssteuerelement um ganze
 * Absätze ohne Text eine Kommentarmarke kommt, bevor wieder Text kommt (#477). Text im letzten solchen
 * Steuerelement davor genügt. Datum, Auswahllisten, Bildfelder und Bausteine sind davon nicht betroffen.
 */

/** Der Platzhalter der Engine; sie setzt ihn selbst, sobald der Cursor in ein leeres Steuerelement kommt. */
const PLACEHOLDER = `<w:r><w:t xml:space="preserve">${"\u00a0".repeat(4)}</w:t></w:r>`;
/** Neben einem Bild oder einer Tabelle: Als Platzhalter verschwänden sie, sobald jemand hineinschreibt. */
const HIDDEN_SPACE = '<w:r><w:rPr><w:vanish/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>';

/** Ein offenes oder geschlossenes Steuerelement mit seinen Stellen im XML; -1, solange sie nicht bekannt sind. */
type Control = {
  /** In einer Zeile; dort stört die leere Stelle nicht. */
  isInline: boolean;
  /** Von einer Art, die LibreOffice auch leer liest, oder in so einem. */
  isUnaffected: boolean;
  properties: number;
  content: number;
  insertAt: number;
  end: number;
};

const TOKEN =
  /<w:p[ >]|<\/w:p>|<w:sdt>|<\/w:sdtPr>|<w:sdtContent>|<\/w:sdtContent>|<w:r[ >]|<w:commentRangeStart|<w:commentRangeEnd|<w:commentReference|<w:t(?: [^>]*)?>[^<]/g;
const UNAFFECTED = /<w:(?:date|dropDownList|comboBox|picture|docPartObj|docPartList|citation)\b/;
const OTHER_CONTENT = /<w:(?:t|drawing|pict|object|tbl|fldChar|sdt)\b|<mc:AlternateContent|<m:oMath/;

/** Die Steuerelemente, die Text brauchen, weil sonst eine Kommentarmarke zuerst kommt. */
const controlsToFill = (xml: string): Control[] => {
  const open: Control[] = [];
  const found: Control[] = [];
  const at = { paragraphs: 0, start: 0, properties: 0 };
  /** Das letzte Steuerelement seit dem letzten Text. */
  const last: { control: Control | null } = { control: null };
  const enter = (content: number): void => {
    const control = {
      isInline: at.paragraphs > 0,
      isUnaffected: open.at(-1)?.isUnaffected || UNAFFECTED.test(xml.slice(at.start, at.properties)),
      properties: at.properties,
      content,
      insertAt: -1,
      end: -1,
    };
    open.push(control);
    if (control.isUnaffected) last.control = null;
    else if (!control.isInline) last.control = control;
  };
  for (const { 0: token, index } of xml.matchAll(TOKEN)) {
    const inside = open.at(-1);
    // Der erste Absatz im Steuerelement hat hier seine Eigenschaften hinter sich.
    if (inside?.insertAt === -1 && at.paragraphs > 0 && !token.startsWith("</w:sdt")) inside.insertAt = index;
    if (token.startsWith("<w:p")) at.paragraphs += 1;
    else if (token === "</w:p>") at.paragraphs -= 1;
    else if (token === "<w:sdt>") at.start = index;
    else if (token === "</w:sdtPr>") at.properties = index;
    else if (token === "<w:sdtContent>") enter(index + token.length);
    else if (token === "</w:sdtContent>") {
      const closed = open.pop();
      if (closed) closed.end = index;
    } else if (token.startsWith("<w:t")) last.control = null;
    else if (token === "<w:commentRangeEnd" || token === "<w:commentReference") {
      if (last.control && last.control.insertAt !== -1) found.push(last.control);
      last.control = null;
    }
  }
  return found;
};

/** Der Teil einer .docx, in dem vor jeder Kommentarmarke nach einem leeren Steuerelement Text steht. */
export const fillControlsBeforeComments = (xml: string): string =>
  controlsToFill(xml).reduceRight((filled, { properties, content, insertAt, end }) => {
    const hasOther = OTHER_CONTENT.test(xml.slice(content, end));
    return [
      filled.slice(0, properties),
      hasOther ? "" : "<w:showingPlcHdr/>",
      filled.slice(properties, insertAt),
      hasOther ? HIDDEN_SPACE : PLACEHOLDER,
      filled.slice(insertAt),
    ].join("");
  }, xml);
