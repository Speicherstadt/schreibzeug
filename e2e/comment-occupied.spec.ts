import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { violations } from "./axe";
import { goTo, protectSheet } from "./sheet";

const cards = (page: Page) => page.getByRole("complementary", { name: "Kommentare" }).getByRole("article");
const field = (page: Page) => page.getByRole("textbox", { name: "Kommentar zur Zelle" });

const compose = async (page: Page, text: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await field(page).fill(text);
  await page.keyboard.press("Control+Enter");
};
const comment = async (page: Page, cell: string, text: string) => {
  await goTo(page, cell);
  await compose(page, text);
};

// Die Engine erlaubt je Zelle einen Kommentar und bricht beim zweiten ohne Rückmeldung ab (#482).
test("a second comment on a cell stays in its field and points to the first", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  await comment(page, "A2", "Anderswo");
  await expect(cards(page)).toHaveCount(1);
  await comment(page, "B4", "Erster");
  await expect(cards(page)).toHaveCount(2);

  await comment(page, "B4", "Zweiter");
  await expect(page.getByRole("alert")).toContainText("B4 hat schon einen Kommentar");
  await expect(field(page)).toHaveValue("Zweiter");
  await expect(field(page)).toBeFocused();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).first()).toContainText("Erster");
  await expect(cards(page).first()).toHaveAttribute("data-active", "true");
  expect(await violations(page, "aside")).toEqual([]);

  // Ist dort geantwortet, ist getan, wozu die Meldung auffordert.
  const reply = cards(page).first().getByRole("textbox", { name: "Antworten" });
  await reply.fill("Als Antwort");
  await reply.press("Control+Enter");
  await expect(cards(page).first()).toContainText("Als Antwort");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(field(page)).toHaveValue("Zweiter");
  await expect(reply).toBeFocused();

  // Erledigt steht er weiter an der Zelle.
  await cards(page).first().getByRole("button", { name: "Als erledigt markieren" }).click();
  await comment(page, "B4", "Dritter");
  await expect(page.getByRole("alert")).toContainText("erledigten Kommentar");
  await expect(field(page)).toHaveValue("Dritter");
  await expect(cards(page).first()).toContainText("Erster");

  // Auf einer Zelle ohne Kommentar geht derselbe Text durch.
  await goTo(page, "B5");
  await field(page).press("Control+Enter");
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(field(page)).toHaveCount(0);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

// Ist ein Objekt ausgewählt, legt die Engine den Kommentar trotzdem auf die aktive Zelle dahinter.
test("a comment is not lost either while a chart is selected on a cell that has one", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  await comment(page, "B4", "Erster");
  await expect(cards(page)).toHaveCount(1);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Diagramm: Säulen" }).click();
  await compose(page, "Zweiter");
  await expect(page.getByRole("alert")).toContainText("B4 hat schon einen Kommentar");
  await expect(field(page)).toHaveValue("Zweiter");
});

// Dort kann man auch dem vorhandenen nicht antworten.
test("on a protected sheet nobody is sent to the comment that is there", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  await comment(page, "B4", "Erster");
  await expect(cards(page)).toHaveCount(1);
  await save(page);
  const path = testInfo.outputPath("geschuetzt.xlsx");
  const stored = await storedDocx(page, openFileId(page));
  writeFileSync(path, protectSheet(stored, 'sheet="1" objects="1"'));

  await page.goBack();
  await upload(page, path, "geschuetzt.xlsx");
  await openDocument(page, "geschuetzt.xlsx", errors);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(cards(page)).toHaveCount(1);
  await comment(page, "B4", "Zweiter");
  await expect(page.getByRole("alert")).toContainText("nicht angelegt");
  await expect(field(page)).toHaveValue("Zweiter");
});
