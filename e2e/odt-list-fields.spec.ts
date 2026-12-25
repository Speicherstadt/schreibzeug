import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

const CONTENT = "content.xml";
const contentOf = (odt: Uint8Array) => strFromU8(unzipSync(odt)[CONTENT] ?? new Uint8Array());

/** angebot.odt mit diesem Text statt seinem. */
const odtWith = (body: string) => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const content = strFromU8(parts[CONTENT] ?? new Uint8Array()).replace(
    /<office:text[\s\S]*<\/office:text>/,
    () => `<office:text>${body}</office:text>`,
  );
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    [CONTENT]: strToU8(content),
  });
};

/** Öffnet die Datei, speichert und lädt neu, zweimal; ergibt den Text der gespeicherten Datei. */
const savedTwice = async (page: Page, testInfo: TestInfo, odt: Uint8Array) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("auswahl.odt");
  writeFileSync(file, odt);
  await openOwnFolder(page, testInfo);
  await upload(page, file, "auswahl.odt");
  await openDocument(page, "auswahl.odt", errors);
  const fileId = openFileId(page);
  for (const _ of [1, 2]) {
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 400 } });
    await page.keyboard.type("x");
    await save(page);
    await page.reload();
    await expectEditorReady(page, errors);
  }
  return contentOf(await storedDocx(page, fileId));
};

const expectList = (content: string) => {
  expect(content).toMatch(/<form:combobox [^>]*form:current-value="Blau"/);
  expect([...content.matchAll(/<form:item form:label="([^"]*)"/g)].map(([, label]) => label)).toEqual([
    "Rot",
    "Blau",
  ]);
};

// x2t speichert sie als Formularfeld, dessen `form:value` es selbst nicht lesen kann: Die Datei ging nicht mehr auf.
test("an .odt with a dropdown list opens again after it was saved", async ({ page }, testInfo) => {
  const items = ["Rot", "Blau"].map(
    (it) => `<loext:list-item loext:display-text="${it}" loext:value="${it}"/>`,
  );
  const odt = odtWith(
    `<text:p>Farbe: <loext:content-control loext:dropdown="true">${items.join("")}Blau</loext:content-control></text:p>`,
  );
  expectList(await savedTwice(page, testInfo, odt));
});

// So schreibt LibreOffice ein Kombinationsfeld, und so liegen Dateien da, die schon einmal gespeichert sind.
test("an .odt with a combo box from a form opens", async ({ page }, testInfo) => {
  const items = ["Rot", "Blau"].map((it) => `<form:item form:label="${it}"/>`).join("");
  const odt = odtWith(
    `<office:forms><form:form form:name="Form"><form:combobox form:name="Farbe" form:control-implementation="ooo:com.sun.star.form.component.ComboBox" xml:id="control1" form:id="control1" form:dropdown="true" form:current-value="Blau" form:value="Rot">${items}</form:combobox></form:form></office:forms>` +
      '<text:p>Farbe: <draw:control text:anchor-type="as-char" svg:width="4cm" svg:height="0.7cm" draw:control="control1"/></text:p>',
  );
  expectList(await savedTwice(page, testInfo, odt));
});
