import { withOdtMarks } from "./odt-comment-marks";
import { withReadableLists } from "./odt-list-fields";
import { withSeparateSections } from "./odt-sections";
import { withPreparedOdf } from "./prepare-odf";

const CONTENT = "content.xml";
const STYLES = "styles.xml";

/**
 * Die .odt für den Editor: Die Engine behält ihre Kommentare (odt-comment-marks.ts), alle Abschnitte kommen an
 * (odt-sections.ts), und x2t kann ihre Auswahllisten lesen (odt-list-fields.ts). Ist nichts zu ändern, dieselben
 * Bytes.
 */
export const prepareOdt = (odt: Uint8Array): Uint8Array =>
  withPreparedOdf(odt, (xml, name, textOf) => {
    if (name !== CONTENT && name !== STYLES) return xml;
    const { content, styles } = withSeparateSections({
      content: withReadableLists(textOf(CONTENT)),
      styles: withReadableLists(textOf(STYLES)),
    });
    return withOdtMarks(name === CONTENT ? CONTENT : STYLES, content, styles);
  });
