import { attribute } from "./odt-tags";

/*
 * x2t liest `form:value` einer Auswahlliste als Zahl (core v9.3.2, OdfFile/Reader/Format/office_forms.cpp,
 * form_combobox::add_attributes), schreibt beim Speichern aber den gewählten Text hinein (OdfFile/Writer/Format/
 * odf_controls_context.cpp, set_value); bei LibreOffice steht dort der Text, auf den das Formular zurückgesetzt wird.
 * Unser WebAssembly-Build fängt den Fehler dabei nicht ab und stürzt ab: Eine .odt mit einer Auswahlliste ging nach dem
 * ersten Speichern nicht mehr auf.
 */

/** Eine Auswahlliste bis zum nächsten Tag. */
const LIST_FIELD = /<form:(?:combobox|listbox)(\s[^<]*)/g;
/** Länger ist keine echte; an langen Tags rechnen die Ausdrücke in Safari hundertmal so lang. */
const MAX_LENGTH = 10_000;
/** Mit allen Attributen davor: Im Wert eines anderen könnte `form:value` auch stehen. */
const VALUE = /^((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*?)\s+form:value(\s*=\s*(?:"[^"]*"|'[^']*'))/;
const currentValue = attribute("form:current-value");

/**
 * Der Teil einer .odt ohne `form:value` an Auswahllisten. Es ist nur der Wert, auf den das Formular zurückgesetzt wird;
 * der gewählte steht in `form:current-value`. Fehlt der, wird der andere zu ihm.
 */
export const withReadableLists = (xml: string): string =>
  xml.replace(LIST_FIELD, (tag: string, attributes: string) => {
    if (attributes.length > MAX_LENGTH) return tag;
    const hasCurrent = currentValue(attributes) !== undefined;
    const readable = attributes.replace(VALUE, (_, before: string, value: string) =>
      hasCurrent ? before : `${before} form:current-value${value}`,
    );
    return tag.slice(0, tag.length - attributes.length) + readable;
  });
