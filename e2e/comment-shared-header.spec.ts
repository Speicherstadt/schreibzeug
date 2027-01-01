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

const COMMENT =
  '<office:annotation office:name="a" loext:resolved="false"><dc:creator>Anna</dc:creator><dc:date>2026-01-01T10:00:00</dc:date><text:p>Stimmt das?</text:p></office:annotation>';
const LINE = `<text:p>Kopf ${COMMENT}mark<office:annotation-end office:name="a"/> z</text:p>`;
const style = (name: string, page: string) =>
  `<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="Standard" style:master-page-name="${page}"><style:paragraph-properties style:page-number="auto"/></style:style>`;
const p = (text: string, name: string) => `<text:p text:style-name="${name}">${text}</text:p>`;

/** Hochformat, Querformat, wieder Hochformat: Die Seitenvorlage „Standard“ gilt für zwei Abschnitte. */
const BODY = p("Eins", "AufStandard") + p("Zwei", "AufQuer") + p("Drei", "AufStandard");
/** Zwei Spalten mitten im Text: mehrere Abschnitte, aber nur einer mit Verweis auf die Kopfzeile. */
const COLUMNS =
  '<style:style style:name="Spalten" style:family="section"><style:section-properties><style:columns fo:column-count="2" fo:column-gap="1cm"/></style:section-properties></style:style>';
const WITH_COLUMNS = `${p("Eins", "AufStandard")}<text:section text:style-name="Spalten" text:name="Spalten">${p("Zwei", "Standard")}</text:section>${p("Drei", "Standard")}`;

/** Auch ein Seitenumbruch im Querformat führt zu „Standard“ zurück. */
const BREAK =
  '<style:style style:name="Umbruch" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style>';
const WITH_BREAK = p("Eins", "AufStandard") + p("Zwei", "AufQuer") + p("Drei", "Umbruch");

/** `commented` ist die Seitenvorlage mit dem Kommentar; die andere hat eigene Kopfzeilen, rechts und links. */
const odt = (area: "header" | "footer", body: string, commented: "Standard" | "Quer" = "Standard") => {
  const pageStyle = (name: "Standard" | "Quer", tag: string) =>
    name === commented ? `${tag}><style:${area}>${LINE}</style:${area}></style:master-page>` : `${tag}/>`;
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "content.xml": strToU8(
      text("content.xml")
        .replace(
          "</office:automatic-styles>",
          `${style("AufStandard", "Standard")}${style("AufQuer", "Quer")}${COLUMNS}${BREAK}$&`,
        )
        .replace(/<office:text[\s\S]*<\/office:text>/, `<office:text>${body}</office:text>`),
    ),
    "styles.xml": strToU8(
      text("styles.xml")
        .replace(
          "</office:automatic-styles>",
          '<style:page-layout style:name="MpmQuer"><style:page-layout-properties fo:page-width="29.7cm" fo:page-height="21cm" style:print-orientation="landscape" fo:margin="2cm"/></style:page-layout>$&',
        )
        .replace(
          /(<style:master-page style:name="Standard"[^>]*)\/>/,
          (_, tag: string) =>
            pageStyle("Standard", tag) +
            pageStyle("Quer", '<style:master-page style:name="Quer" style:page-layout-name="MpmQuer"'),
        ),
    ),
  });
};

/** Öffnet die Datei, tippt oben im Text und gibt die gespeicherten Teile zurück. */
const typedAndSaved = async (page: Page, testInfo: TestInfo, bytes: Uint8Array) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("kopf.odt");
  writeFileSync(file, bytes);
  await openOwnFolder(page, testInfo);
  await upload(page, file, "kopf.odt");
  await openDocument(page, "kopf.odt", errors);
  const fileId = openFileId(page);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 600 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("xyz");
  await save(page);
  expect(errors.filter((error) => error.startsWith("TypeError"))).toEqual([]);
  const parts = unzipSync(await storedDocx(page, fileId));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  return { errors, fileId, content: text("content.xml"), styles: text("styles.xml") };
};

// Mit Marken in beiden Abschnitten fiel der Editor beim ersten Tippen aus.
for (const [name, area, body] of [
  ["header of a page style used twice", "header", BODY],
  ["footer of a page style used twice", "footer", BODY],
  ["header of a page style that comes back with a page break", "header", WITH_BREAK],
  // Mehrere Abschnitte, aber nur einer mit Verweis: Hier bekommt der Kommentar seine Marken.
  ["header of a text with columns", "header", WITH_COLUMNS],
] as const)
  test(`typing works with a comment in the ${name}`, async ({ page }, testInfo) => {
    const { content, styles } = await typedAndSaved(page, testInfo, odt(area, body));
    expect(content).toContain("xyz");
    expect(styles.replace(/<[^>]*>/g, "")).toContain("Kopf mark z");
  });

// Auf „Quer“ folgt „Standard“, wie auf eine Titelseite: Zu ihr kehrt der Text nicht zurück.
test("a comment in the header of the first page stays through two saves", async ({ page }, testInfo) => {
  const body = p("Eins", "AufQuer") + p("Zwei", "Umbruch");
  const { errors, fileId, styles } = await typedAndSaved(page, testInfo, odt("header", body, "Quer"));
  expect(styles).toContain("Stimmt das?");
  await page.reload();
  await expectEditorReady(page, errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 600 } });
  await page.keyboard.type("x");
  await save(page);
  const parts = unzipSync(await storedDocx(page, fileId));
  expect(strFromU8(parts["styles.xml"] ?? new Uint8Array())).toContain("Stimmt das?");
});
