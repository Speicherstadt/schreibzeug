import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";

const area = (kind: string, text: string) =>
  text && `<style:${kind}><text:p>${text}</text:p></style:${kind}>`;
const pageStyle = (name: string, layout: string, header: string, footer: string) =>
  `<style:master-page style:name="${name}" style:page-layout-name="${layout}">${area("header", header)}${area("footer", footer)}</style:master-page>`;
const paragraphStyle = (name: string) =>
  `<style:style style:name="In${name}" style:family="paragraph" style:master-page-name="${name}"/>`;

/**
 * angebot.odt mit zwei Abschnitten, jeder mit eigener Seitenvorlage; `margin` ist der Rand der zweiten, leer: dasselbe
 * Seitenformat wie die erste, so schreibt es auch LibreOffice.
 */
const twoSections = (margin: string, footers: [string, string]) => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  const layout =
    /<style:page-layout style:name="Mpm1">[\s\S]*?<\/style:page-layout>/.exec(text("styles.xml"))?.[0] ?? "";
  const second = layout
    .replace('"Mpm1"', '"Zwei"')
    .replace(/fo:margin-left="[^"]*"/, `fo:margin-left="${margin}"`);
  const styles = text("styles.xml")
    .replace(layout, layout + second)
    .replace(
      "</office:master-styles>",
      `${pageStyle("A", "Mpm1", "Kopf eins", footers[0])}${pageStyle("B", margin ? "Zwei" : "Mpm1", "Kopf zwei", footers[1])}</office:master-styles>`,
    );
  const content = text("content.xml")
    .replace(
      "</office:automatic-styles>",
      `${paragraphStyle("A")}${paragraphStyle("B")}</office:automatic-styles>`,
    )
    .replace(
      /(<\/text:sequence-decls>)[\s\S]*<\/office:text>/,
      '$1<text:p text:style-name="InA">Erster Abschnitt</text:p><text:p text:style-name="InB">Zweiter Abschnitt</text:p></office:text>',
    );
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "styles.xml": strToU8(styles),
    "content.xml": strToU8(content),
  });
};

for (const [name, margin, footers, expected] of [
  ["the same page format", "", ["", ""], ["Kopf eins", "Kopf zwei"]],
  [
    "a header and a footer",
    "4cm",
    ["Fuss eins", "Fuss zwei"],
    ["Kopf eins", "Fuss eins", "Kopf zwei", "Fuss zwei"],
  ],
  // Gegenprobe: So bleiben beide.
  ["only headers and different page formats", "4cm", ["", ""], ["Kopf eins", "Kopf zwei"]],
] as [string, string, [string, string], string[]][])
  test(`an .odt keeps the headers and footers of two sections with ${name}`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    const file = testInfo.outputPath("abschnitte.odt");
    writeFileSync(file, twoSections(margin, footers));
    await openOwnFolder(page, testInfo);
    await upload(page, file, "abschnitte.odt");
    await openDocument(page, "abschnitte.odt", errors);
    const fileId = openFileId(page);
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 400 } });
    await page.keyboard.type("x");
    await save(page);
    const styles = strFromU8(unzipSync(await storedDocx(page, fileId))["styles.xml"] ?? new Uint8Array());
    for (const text of expected) expect.soft(styles.replace(/<[^>]*>/g, "|")).toContain(text);
  });
