import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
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
import { test } from "./test";

/** Kommentare auf den Folien einer .odp (#593). */

/** Wie LibreOffice einen Kommentar auf einer Folie schreibt. */
const comment = (author: string, ...paragraphs: string[]) =>
  `<officeooo:annotation svg:x="5cm" svg:y="3cm"><dc:creator>${author}</dc:creator><dc:date>2026-01-01T10:00:00</dc:date>${paragraphs.map((text) => `<text:p>${text}</text:p>`).join("")}</officeooo:annotation>`;

/** Wie Schreibzeug ihn früher gespeichert hat: auf vier Fünfteln seiner Stelle, mit dem Umbruch als bloßem Zeichen. */
const savedBefore = (author: string, text: string) =>
  `<office:annotation svg:y="68pt" svg:x="113.4pt" office:name="comment_0"><dc:creator>${author}</dc:creator><dc:date>2026-01-01T10:00:00</dc:date><text:p>${text}</text:p></office:annotation>`;

/** vortrag.odp mit diesen Kommentaren auf den ersten beiden Folien. */
const odpWith = (first: string, second: string) => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/vortrag.odp")));
  const [one = "", two = "", ...others] = strFromU8(parts["content.xml"] ?? new Uint8Array()).split(
    "</draw:page>",
  );
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "content.xml": strToU8([one + first, two + second, ...others].join("</draw:page>")),
  });
};

/** Je Folie die Kommentare: Text und Stelle, auf ganze Punkt. */
const storedComments = async (page: Page, fileId: string) => {
  const content = strFromU8(unzipSync(await storedDocx(page, fileId))["content.xml"] ?? new Uint8Array());
  return content
    .split("</draw:page>")
    .slice(0, -1)
    .map((slide) =>
      [...slide.matchAll(/<office(?:ooo)?:annotation([^>]*)>([\s\S]*?)<\/office(?:ooo)?:annotation>/g)].map(
        ([, tag = "", inner = ""]) => [
          inner
            .replace(/<dc:[\s\S]*?<\/dc:\w+>/g, "")
            .replaceAll("<text:line-break/>", "|")
            .replace(/<[^>]*>/g, ""),
          ...["x", "y"].map((axis) =>
            Math.round(Number(new RegExp(` svg:${axis}="([\\d.]+)pt"`).exec(tag)?.[1])),
          ),
        ],
      ),
    );
};

const open = async (page: Page, testInfo: TestInfo, odp: Uint8Array) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("kommentare.odp");
  writeFileSync(file, odp);
  await openOwnFolder(page, testInfo);
  await upload(page, file, "kommentare.odp");
  await openDocument(page, "kommentare.odp", errors);
  return errors;
};

const card = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });

const addComment = async (page: Page, text: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Folie" }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(card(page, text)).toBeVisible();
};

// Sonst sind sie nach dem ersten Speichern und Öffnen weg, mit dem nächsten Speichern auch aus der Datei.
for (const [origin, first, second] of [
  [
    "LibreOffice",
    comment("Anna", "Kosten &amp; &lt;Nutzen&gt;", "Zweiter Absatz") + comment("Ben", "Gut"),
    comment("Anna", "Auf Folie zwei"),
  ],
  [
    "an earlier version",
    savedBefore("Anna", "Kosten &amp; &lt;Nutzen&gt;\nZweiter Absatz") + savedBefore("Ben", "Gut"),
    savedBefore("Anna", "Auf Folie zwei"),
  ],
] as const)
  test(`the comments on slides of an .odp from ${origin} stay through two saves`, async ({
    page,
  }, testInfo) => {
    const errors = await open(page, testInfo, odpWith(first, second));
    const fileId = openFileId(page);
    for (const text of ["Runde eins", "Runde zwei"]) {
      await addComment(page, text);
      await save(page);
      const [one = [], two] = await storedComments(page, fileId);
      // 5 cm und 3 cm in Punkt.
      expect(one.slice(0, 2)).toEqual([
        ["Kosten &amp; &lt;Nutzen&gt;|Zweiter Absatz", 142, 85],
        ["Gut", 142, 85],
      ]);
      expect(two).toEqual([["Auf Folie zwei", 142, 85]]);
      await page.reload();
      await expectEditorReady(page, errors);
    }
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await expect(page.getByRole("article")).toHaveCount(5);
    await expect(card(page, "Kosten & <Nutzen>")).toBeVisible();
  });

test("the comments of an .odp move and go with their slide", async ({ page }, testInfo) => {
  await open(page, testInfo, odpWith(comment("Anna", "Auf eins"), comment("Ben", "Auf zwei")));
  const fileId = openFileId(page);
  const texts = async () => (await storedComments(page, fileId)).map((slide) => slide.map(([text]) => text));
  await page.getByTestId("engine-frame").click({ position: { x: 90, y: 90 } });
  await page.keyboard.press("Control+ArrowDown");
  await save(page);
  expect(await texts()).toEqual([["Auf zwei"], ["Auf eins"], []]);
  await page.keyboard.press("Delete");
  await save(page);
  expect(await texts()).toEqual([["Auf zwei"], []]);
});
