import { withOdtMarks } from "./odt-comment-marks";
import { withSeparateSections } from "./odt-sections";
import { withPreparedParts } from "./prepared";

const CONTENT = "content.xml";
const STYLES = "styles.xml";

/**
 * Die .odt für den Editor: Die Engine behält ihre Kommentare (odt-comment-marks.ts), und alle Abschnitte kommen an
 * (odt-sections.ts). Beides in einem, damit die Datei nur einmal gepackt wird; ist nichts zu ändern, dieselben Bytes.
 */
export const prepareOdt = (odt: Uint8Array): Uint8Array =>
  withPreparedParts(
    odt,
    (name) => name === CONTENT || name === STYLES,
    (xml, name, textOf) => {
      if (name === CONTENT) return withOdtMarks(CONTENT, xml, textOf(STYLES));
      const content = textOf(CONTENT);
      const separated = withSeparateSections(xml, content);
      return withOdtMarks(STYLES, content, separated);
    },
  );
