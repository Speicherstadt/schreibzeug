import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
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

const comment = (text: string, name = "") =>
  `<office:annotation${name && ` office:name="${name}"`} loext:resolved="false"><dc:creator>Anna</dc:creator><dc:date>2026-01-01T10:00:00</dc:date><text:p>${text}</text:p></office:annotation>`;
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
const paragraph = (inner: string) => `<text:p>${inner}</text:p>`;

/** Wie LibreOffice sie schreibt: der Text in einem Stück, ohne markierten Text kein Name und kein Ende. */
const TEXT = [
  paragraph(
    `${comment("Am Anfang")}Ein ${comment("Markiert", "a")}Ent${comment("Im Wort")}wurf${end("a")} hier`,
  ),
  paragraph(`Über ${comment("Zwei Absätze", "b")}zwei`),
  paragraph(`Absätze${end("b")} und${comment("Am Ende")}`),
].join("");
const HEADER = paragraph(
  `Kopf ${comment("In der Kopfzeile", "c")}zeile${end("c")}${comment("Am Ende der Kopfzeile")}`,
);
const COMMENTS = [
  "Am Anfang",
  "Markiert",
  "Im Wort",
  "Zwei Absätze",
  "Am Ende",
  "In der Kopfzeile",
  "Am Ende der Kopfzeile",
];

/** angebot.odt mit eigenem Text und eigener Kopfzeile. */
const withComments = () => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "content.xml": strToU8(text("content.xml").replace("</text:sequence-decls>", `$&${TEXT}`)),
    "styles.xml": strToU8(
      text("styles.xml").replace(
        /(<style:master-page style:name="Standard"[^>]*)\/>/,
        `$1><style:header>${HEADER}</style:header></style:master-page>`,
      ),
    ),
  });
};

/** Welche der Kommentare in der Datei stehen, und welcher Text markiert ist. */
const storedComments = async (page: Page, fileId: string) => {
  const parts = unzipSync(await storedDocx(page, fileId));
  const xml =
    strFromU8(parts["content.xml"] ?? new Uint8Array()) + strFromU8(parts["styles.xml"] ?? new Uint8Array());
  const plain = (part: string) =>
    part.replace(/<office:annotation[ >][\s\S]*?<\/office:annotation>/g, "").replace(/<[^>]*>/g, "");
  return Object.fromEntries(
    [...xml.matchAll(/<office:annotation([ >][\s\S]*?)<\/office:annotation>/g)].map(
      ({ 0: whole, 1: inner = "", index }) => {
        const after = xml.slice(index + whole.length);
        const name = / office:name="([^"]+)"/.exec(inner)?.[1];
        const marked = name
          ? after.slice(0, Math.max(after.indexOf(`<office:annotation-end office:name="${name}"`), 0))
          : "";
        return [COMMENTS.find((text) => inner.includes(`>${text}<`)) ?? inner, plain(marked)];
      },
    ),
  );
};

// Sonst stehen sie nur bis zum ersten Speichern in der Spalte (#577).
test("the comments LibreOffice wrote into an .odt stay through two saves", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("kommentare.odt");
  writeFileSync(file, withComments());
  await openOwnFolder(page, testInfo);
  await upload(page, file, "kommentare.odt");
  await openDocument(page, "kommentare.odt", errors);
  const fileId = openFileId(page);
  for (const round of [1, 2]) {
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 600 } });
    await page.keyboard.type("x");
    await save(page);
    expect(await storedComments(page, fileId), `Runde ${round}`).toEqual({
      "Am Anfang": "",
      Markiert: "Entwurf",
      "Im Wort": "",
      "Zwei Absätze": "zweiAbsätze",
      "Am Ende": "",
      "In der Kopfzeile": "zeile",
      "Am Ende der Kopfzeile": "",
    });
    await page.reload();
    await expectEditorReady(page, errors);
  }
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(COMMENTS.length);
});
