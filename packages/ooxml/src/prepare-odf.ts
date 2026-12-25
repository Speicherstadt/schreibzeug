import { withWholeCharacters } from "./odf-characters";
import { withPreparedParts } from "./prepared";

/** Was x2t aus einer OpenDocument-Datei liest, auch aus einem Diagramm darin. */
const READ_BY_X2T = /(?:^|\/)(?:content|styles|meta|settings)\.xml$/;

/**
 * Wie `withPreparedParts` für die Teile, die x2t liest, und danach mit heilen Zeichen über U+FFFF
 * (odf-characters.ts). Alles in einem, damit die Datei nur einmal gepackt wird.
 */
export const withPreparedOdf = (
  file: Uint8Array,
  change: (xml: string, name: string, textOf: (name: string) => string) => string,
): Uint8Array =>
  withPreparedParts(
    file,
    (name) => READ_BY_X2T.test(name),
    (xml, name, textOf) => withWholeCharacters(change(xml, name, textOf)),
  );

/** Die .ods für den Editor; dieselben Bytes, wenn sie keine Zeichen über U+FFFF hat. */
export const prepareOds = (ods: Uint8Array): Uint8Array => withPreparedOdf(ods, (xml) => xml);
