import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { callTool, writeToken } from "./mcp";
import { formulaBar, goTo } from "./sheet";

/**
 * Wohin der Tastaturfokus geht, wenn die Suchleiste oder ein Dialog über dem Dokument zugeht
 * (WCAG 2.2, 2.4.3; #224): Wer vorher im Dokument war, tippt dort weiter.
 */

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const preise = join(import.meta.dirname, "../test-files/preise.xlsx");

/** Der Filterknopf von A1 in preise.xlsx, im Frame (Breiten aus test-files/make.ts). */
const FILTER_BUTTON = { x: 170, y: 62 };

/** hello.docx im Editor, mit dem Cursor hinter „Hallo Schreibzeug“. */
const openHello = async (page: Page, testInfo: TestInfo): Promise<string> => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  return openFileId(page);
};

const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");

const pickFromMenu = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menu", { name: menu }).getByRole("menuitem", { name: entry }).click();
};

const searchBar = (page: Page) => page.getByRole("search", { name: "Suchen und ersetzen" });
const linkDialog = (page: Page) => page.getByRole("dialog", { name: "Link einfügen" });

/** preise.xlsx im Editor. */
const openPreise = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, preise, "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
};

/** Schaltet den Filter ein und öffnet ihn an der Kopfzelle A1. */
const openFilter = async (page: Page) => {
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  // Die Engine zeichnet den Knopf in A1 erst etwas nach dem Einschalten (spreadsheet.spec.ts).
  const filter = page.getByRole("dialog", { name: "Filter" });
  await expect(async () => {
    await page.getByTestId("engine-frame").click({ position: FILTER_BUTTON });
    await expect(filter).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  return filter;
};

/**
 * Tippt ohne Klick weiter und sucht den Text in der gespeicherten Datei. Ein <dialog> meldet `close`
 * erst nach dem Schließen; Playwright tippte sonst schneller als jede Person in diese Lücke.
 */
const expectTypingInDocument = async (page: Page, fileId: string) => {
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("XYZ");
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await save(page);
  expect(await storedXml(page, fileId)).toContain("XYZ");
};

test.describe("typing goes on in the document", () => {
  test("after Escape in the search bar", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    await page.keyboard.press("Control+f");
    await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(searchBar(page)).toHaveCount(0);
    await expectTypingInDocument(page, fileId);
  });

  test("after the search bar's close button", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    await page.keyboard.press("Control+f");
    await searchBar(page).getByRole("button", { name: "Suche schließen" }).click();
    await expect(searchBar(page)).toHaveCount(0);
    await expectTypingInDocument(page, fileId);
  });

  test("after Escape in the link dialog opened with Strg+K", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    await page.keyboard.press("Control+k");
    await expect(linkDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(linkDialog(page)).toHaveCount(0);
    await expectTypingInDocument(page, fileId);
  });

  test("after a dialog from the menu, whose entry is gone by then", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    await pickFromMenu(page, "Einfügen", "Link …");
    await linkDialog(page).getByRole("button", { name: "Abbrechen" }).click();
    await expect(linkDialog(page)).toHaveCount(0);
    await expect(engineInput(page)).toBeFocused();
    // Ein Dialog, den nicht die Ansicht des Editors, sondern die Seite zeigt.
    await pickFromMenu(page, "Datei", "Versionen …");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectTypingInDocument(page, fileId);
  });

  test("in a spreadsheet, after a dialog from the menu and after a column's filter", async ({
    page,
  }, testInfo) => {
    await openPreise(page, testInfo);
    await goTo(page, "A1");
    await pickFromMenu(page, "Daten", "Dropdown-Liste …");
    await expect(page.getByRole("dialog", { name: "Dropdown-Liste" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(engineInput(page)).toBeFocused();

    const filter = await openFilter(page);
    await page.keyboard.press("Escape");
    await expect(filter).toHaveCount(0);
    await expect(engineInput(page)).toBeFocused();
  });

  test("in a note, after a dialog from the menu", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, "Notiz (Markdown)", "Fokus");
    const text = page.getByTestId("text-editor").getByRole("textbox");
    await expect(text).toBeFocused();
    await pickFromMenu(page, "Einfügen", "Link …");
    await expect(linkDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(linkDialog(page)).toHaveCount(0);
    await expect(text).toBeFocused();
    await page.keyboard.type("XYZ");
    await expect(text).toContainText("XYZ");
    const fileId = openFileId(page);
    await save(page);
    expect(new TextDecoder().decode(await storedDocx(page, fileId))).toContain("XYZ");
  });
});

test("a button that opened the search or a dialog with the keyboard gets the focus back", async ({
  page,
}, testInfo) => {
  await openHello(page, testInfo);
  const link = page.getByRole("toolbar").getByRole("button", { name: "Link einfügen", exact: true });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(linkDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(linkDialog(page)).toHaveCount(0);
  await expect(link).toBeFocused();
  await page.keyboard.press("Control+f");
  await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
});

test("the search bar returns to the document when someone went there in between", async ({
  page,
}, testInfo) => {
  const fileId = await openHello(page, testInfo);
  await page.getByRole("toolbar").getByRole("button", { name: "Fett", exact: true }).click();
  await page.keyboard.press("Control+f");
  await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await expect(engineInput(page)).toBeFocused();
  await searchBar(page).getByRole("button", { name: "Suche schließen" }).click();
  await expectTypingInDocument(page, fileId);
});

test("typing stays out of the document while another dialog is still open over it", async ({
  page,
}, testInfo) => {
  const fileId = await openHello(page, testInfo);
  const token = await writeToken(page.request);
  await pickFromMenu(page, "Datei", "Versionen …");
  const versions = page.getByRole("dialog", { name: "Versionen von hello.docx" });
  // Der Knopf ist deaktiviert, solange der Server antwortet: Der Fokus fällt dabei auf die Seite.
  await versions.getByRole("button", { name: /behalten/i }).click();
  await expect(versions.locator('button[aria-pressed="true"]')).toBeEnabled();
  // Der Assistent fragt über dem offenen Dialog nach (use-agent.tsx).
  const job = callTool(page.request, token, "replace_text", { id: fileId, search: "Hallo", replace: "X" });
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await job;
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(versions).toBeVisible();
  // Die Engine nähme Tasten auch hinter einem modalen Dialog an.
  await page.keyboard.type("XYZ");
  await expect(engineInput(page)).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("danach");
  await save(page);
  const xml = await storedXml(page, fileId);
  expect(xml).toContain("danach");
  expect(xml).not.toContain("XYZ");
});

for (const { when, start } of [
  {
    when: "before the search opened",
    start: async (page: Page, box: Locator) => {
      await box.click();
      await page.keyboard.press("Control+f");
    },
  },
  {
    when: "while the search was open",
    start: async (page: Page, box: Locator) => {
      await page.keyboard.press("Control+f");
      await expect(searchBar(page)).toBeVisible();
      await box.click();
    },
  },
]) {
  test(`the sheet's name box gets the focus back, clicked ${when}`, async ({ page }, testInfo) => {
    await openPreise(page, testInfo);
    await goTo(page, "B4");
    const held = await formulaBar(page).inputValue();
    expect(held).not.toBe("");
    const box = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
    await start(page, box);
    await searchBar(page).getByRole("button", { name: "Suche schließen" }).click();
    await expect(searchBar(page)).toHaveCount(0);
    // Ein Bezug fürs Namensfeld überschriebe sonst die ausgewählte Zelle.
    await page.keyboard.press("Control+a");
    await page.keyboard.type("D9");
    await page.keyboard.press("Enter");
    await goTo(page, "B4");
    await expect(formulaBar(page)).toHaveValue(held);
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });
}

test.describe("in a narrow window", () => {
  test.use({ viewport: { width: 600, height: 800 } });

  test("typing goes on in the document as well", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    await page.getByTestId("engine-frame").click({ position: { x: 300, y: 210 } });
    await page.keyboard.press("Control+f");
    await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
  });
});

test.describe("a button clicked with the mouse does not keep the focus", () => {
  test("typing goes on in the document after the search bar", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    const bold = page.getByRole("toolbar").getByRole("button", { name: "Fett", exact: true });
    await bold.click();
    await expect(bold).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+f");
    await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("neu wort");
    // Auf dem Knopf schaltete die Leertaste „Fett“ wieder aus.
    await expect(bold).toHaveAttribute("aria-pressed", "true");
    await save(page);
    expect(await storedXml(page, fileId)).toContain("neu wort");
  });

  test("typing goes on in the document after the link dialog", async ({ page }, testInfo) => {
    const fileId = await openHello(page, testInfo);
    await page.getByRole("toolbar").getByRole("button", { name: "Link einfügen", exact: true }).click();
    await linkDialog(page).getByLabel("Adresse").fill("https://example.org");
    await linkDialog(page).getByLabel("Angezeigter Text").fill("Beispiel");
    await linkDialog(page).getByRole("button", { name: "Einfügen", exact: true }).click();
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("neu wort");
    await expect(linkDialog(page)).toHaveCount(0);
    await save(page);
    expect(await storedXml(page, fileId)).toContain("neu wort");
  });
});

test("a click beside a column's filter leads back into the sheet", async ({ page }, testInfo) => {
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await openFilter(page);
  await page.getByTestId("editor-status").click();
  await expect(page.getByRole("dialog", { name: "Filter" })).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

  test("Escape on a hardware keyboard leads into the document, a tap does not", async ({
    page,
  }, testInfo) => {
    await openHello(page, testInfo);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.keyboard.press("Control+f");
    await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
    await searchBar(page).getByRole("button", { name: "Suche schließen" }).tap();
    await expect(searchBar(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(engineInput(page)).not.toBeFocused();
    await page.keyboard.press("Control+f");
    await expect(searchBar(page).getByLabel("Suchen", { exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
  });
});

test("Escape closes the search bar from its buttons, too", async ({ page }, testInfo) => {
  await openHello(page, testInfo);
  await page.keyboard.press("Control+h");
  await searchBar(page).getByRole("button", { name: "Groß-/Kleinschreibung beachten" }).press("Escape");
  await expect(searchBar(page)).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
});
