import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { documentXml, partXml } from "./docx";
import { goTo } from "./sheet";

/** Kommentare mit Antworten, Erledigen und Löschen. */

type CellWindow = {
  Asc: { editor: { wb: { getWorksheet: () => { visibleRange: { r1: number } } } } };
};

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

test("comments on a selection, answers, resolves and deletes it", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  const fileId = openFileId(page);
  await page.getByRole("button", { name: "Alles auswählen" }).click();

  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Bitte prüfen");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();

  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  await expect(card).toContainText("Bitte prüfen");
  await expect(card).toContainText("Hallo Schreibzeug");
  await expect(page.getByRole("button", { name: "Kommentare", exact: true })).toContainText("1");

  await card.getByRole("textbox", { name: "Antworten" }).fill("Ist erledigt");
  await card.getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(card).toContainText("Ist erledigt");

  await save(page);
  const saved = await storedDocx(page, fileId);
  const comments = partXml(saved, "word/comments.xml");
  expect(comments).toContain("Bitte prüfen");
  expect(comments).toContain("Ist erledigt");
  expect(documentXml(saved)).toContain("<w:commentRangeStart");

  await card.getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(card).toHaveAttribute("data-resolved", "true");

  await card.getByRole("button", { name: "Kommentar löschen" }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await save(page);
  expect(documentXml(await storedDocx(page, fileId))).not.toContain("<w:commentRangeStart");
});

test("comments on a slide and keeps the comment in the .pptx", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const fileId = openFileId(page);

  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Folie" }).fill("Titel kürzer?");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  await expect(card).toContainText("Titel kürzer?");
  await expect(page.getByRole("button", { name: "Kommentare", exact: true })).toContainText("1");

  await save(page);
  const parts = Object.entries(unzipSync(await storedDocx(page, fileId)))
    .filter(([name]) => name.startsWith("ppt/comments/"))
    .map(([, bytes]) => strFromU8(bytes));
  expect(parts.join("")).toContain("Titel kürzer?");
});

test("comments on a cell, answers it and keeps it in the .xlsx", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  const fileId = openFileId(page);
  const nameBox = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
  await nameBox.fill("B2");
  await nameBox.press("Enter");

  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Kommentar" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Preis von 2025?");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  await expect(card).toContainText("Preis von 2025?");
  await expect(card).toContainText("B2");
  await card.getByRole("textbox", { name: "Antworten" }).fill("Ja, noch alt");
  await card.getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(card).toContainText("Ja, noch alt");

  await save(page);
  const parts = Object.entries(unzipSync(await storedDocx(page, fileId)))
    .filter(([name]) => /^xl\/(comments|threadedComments)/.test(name))
    .map(([, bytes]) => strFromU8(bytes))
    .join("");
  expect(parts).toContain("Preis von 2025?");
  expect(parts).toContain("Ja, noch alt");
});

for (const { name, menu, entry, goToLabel, position, here } of [
  {
    name: "vortrag.pptx",
    menu: "Einfügen",
    entry: "Kommentar",
    goToLabel: "Zur Folie springen",
    position: "slide-position",
    here: "Folie 1 von 3",
  },
  {
    name: "formular.pdf",
    menu: "Kommentieren",
    entry: "Notiz",
    goToLabel: "Zur Seite springen",
    position: "pdf-position",
    here: "Seite 1 von 2",
  },
])
  test(`leads from a comment to its place in ${name}, also only to look at`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", name), name);
    await openDocument(page, name, errors);
    const fileId = openFileId(page);
    const frame = page.getByTestId("engine-frame");
    const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
    const goTo = card.getByRole("button", { name: goToLabel, exact: true });
    const moveAway = async () => {
      await frame.hover({ position: { x: 400, y: 300 } });
      await expect(async () => {
        for (const _ of Array(10)) await page.mouse.wheel(0, 100);
        await expect(page.getByTestId(position)).not.toHaveText(here, { timeout: 500 });
      }).toPass();
    };

    await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
    await page.getByRole("menuitem", { name: entry, exact: true }).click();
    await page.getByRole("complementary").getByRole("textbox").fill("Hier");
    await page.keyboard.press("Control+Enter");
    await expect(card).toContainText("Hier");
    await expect(goTo).toHaveAccessibleDescription("Hier");
    await expect(page.getByTestId(position)).toHaveText(here);

    await moveAway();
    await goTo.click();
    await expect(page.getByTestId(position)).toHaveText(here);
    await moveAway();
    await goTo.press("Enter");
    await expect(page.getByTestId(position)).toHaveText(here);
    await save(page);

    // Eine ältere Version öffnet nur zum Ansehen; dafür kommt eine neuere darüber.
    const versions = await page.request.get(`/api/files/${fileId}/versions`);
    const commented = Math.max(
      ...((await versions.json()) as { number: number }[]).map(({ number }) => number),
    );
    const first = await page.request.get(`/api/files/${fileId}/content?version=1`);
    await page.goto("about:blank");
    const stored = await page.request.put(`/api/files/${fileId}/content`, { data: await first.body() });
    expect(stored.ok()).toBe(true);
    await page.goto(`/edit/${fileId}?version=${commented}`);
    await expect(page.getByTestId("editor-status")).toHaveText("Nur ansehen");
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await moveAway();
    await goTo.click();
    await expect(page.getByTestId(position)).toHaveText(here);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("an empty sheet says that it has no comments, though another sheet has some", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Preis von 2025?");
  await page.keyboard.press("Control+Enter");
  const panel = page.getByRole("complementary", { name: "Kommentare" });
  await expect(panel.getByRole("article")).toHaveCount(1);

  await page.getByRole("tab").last().click();
  await expect(panel.getByText("Keine Kommentare auf diesem Blatt. Wähle eine Zelle")).toBeVisible();
  await page.getByRole("tab").first().click();
  await expect(panel.getByRole("article")).toHaveCount(1);
});

test("leads to the cell of a comment, also of a resolved one", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  await goTo(page, "B2");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Preis von 2025?");
  await page.keyboard.press("Control+Enter");
  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  const firstRow = () =>
    page
      .getByTestId("engine-frame")
      .contentFrame()
      .locator("body")
      .evaluate(() => (window as unknown as CellWindow).Asc.editor.wb.getWorksheet().visibleRange.r1);
  const jumps = async () => {
    await goTo(page, "A200");
    await expect.poll(firstRow).toBeGreaterThan(100);
    await card.getByRole("button", { name: "B2" }).click();
    await expect.poll(firstRow).toBeLessThan(20);
  };

  await jumps();
  await card.getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(card).toHaveAttribute("data-resolved", "true");
  await jumps();
});

test("the jump to an open comment leaves its cell highlighted", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  await goTo(page, "B2");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kommentar", exact: true }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Zelle" }).fill("Preis von 2025?");
  await page.keyboard.press("Control+Enter");
  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  await expect(card).toBeVisible();
  await goTo(page, "D9");
  /** Gelbe Bildpunkte über den Zellen: Damit hebt die Engine die Zelle hervor (CellComment.js selectComment). */
  const yellow = () =>
    page
      .getByTestId("engine-frame")
      .contentFrame()
      .locator("#ws-canvas-overlay")
      .evaluate((canvas: HTMLCanvasElement) => {
        const { data } = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? {};
        return Array.from({ length: (data?.length ?? 0) / 4 }, (_, i) =>
          data?.slice(i * 4, i * 4 + 4),
        ).filter((pixel) => pixel?.[0] === 255 && pixel[1] === 255 && pixel[2] === 0 && (pixel[3] ?? 0) > 0)
          .length;
      });

  expect(await yellow()).toBe(0);
  await card.getByRole("button", { name: "B2" }).click();
  await expect.poll(yellow, { timeout: 5000 }).toBeGreaterThan(100);
});
