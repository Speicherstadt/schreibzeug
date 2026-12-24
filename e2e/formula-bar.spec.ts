import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";

/**
 * Wohin getippt wird, nachdem die Leiste der Tabelle benutzt wurde (#399): Ist die Bearbeitung einer Zelle zu Ende
 * oder eine andere Zelle angeklickt, geht die nächste Eingabe in die ausgewählte Zelle.
 */

/** Zellen einer neuen Tabelle bei 100 %, im Frame. */
const CELLS = { E14: { x: 300, y: 300 }, H19: { x: 500, y: 400 } } as const;

const openSheet = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Leiste");
  await expectEditorReady(page, errors);
};

const clickCell = (page: Page, cell: keyof typeof CELLS) =>
  page.getByTestId("engine-frame").click({ position: CELLS[cell] });

/** Das Element im Frame, an das die Tasten gehen. */
const focused = (page: Page) =>
  formulaBar(page).evaluate((bar) =>
    bar.ownerDocument.hasFocus() ? bar.ownerDocument.activeElement?.id : null,
  );

const typeLine = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
};

/** Was in den Zellen steht, gelesen, wenn alles getippt ist. */
const expectCells = async (page: Page, cells: Record<string, string>) => {
  for (const [reference, value] of Object.entries(cells)) {
    // Erst woandershin: Ein Sprung auf die ausgewählte Zelle ließe stehen, was nur in der Leiste steht.
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("");
    await goTo(page, reference);
    await expect(formulaBar(page), reference).toHaveValue(value);
  }
};

test("a click on a cell after one into the formula bar leads the typing into the cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await clickCell(page, "H19");
  await expect(nameBox(page)).toHaveValue("H19");
  await typeLine(page, "Test");
  await expectCells(page, { H19: "Test", E14: "" });
});

test("after Enter in the formula bar the typing goes on in the cell below", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await typeLine(page, "Hallo");
  await expect(nameBox(page)).toHaveValue("E15");
  await typeLine(page, "Zwei");
  await expect(nameBox(page)).toHaveValue("E16");
  await expectCells(page, { E14: "Hallo", E15: "Zwei" });
});

test("a click on a cell after one into the name box leads the typing into the cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await nameBox(page).click();
  await clickCell(page, "E14");
  await typeLine(page, "Test");
  await expect(nameBox(page)).toHaveValue("E15");
  await expectCells(page, { E14: "Test" });
});

test("after Escape and Tab in the formula bar the typing goes into the selected cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("verworfen");
  await page.keyboard.press("Escape");
  await typeLine(page, "Eins");
  await clickCell(page, "H19");
  await formulaBar(page).click();
  await page.keyboard.type("Zwei");
  await page.keyboard.press("Tab");
  await expect(nameBox(page)).toHaveValue("I19");
  await typeLine(page, "Drei");
  await expectCells(page, { E14: "Eins", H19: "Zwei", I19: "Drei" });
});

test("the formula bar opens again with a second click, and keeps the focus while typing", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await expect(formulaBar(page)).toHaveValue("Hallo");
  expect(await focused(page)).toBe("ce-cell-content");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("-");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  expect(await focused(page)).toBe("ce-cell-content");
  await typeLine(page, "!");
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await typeLine(page, "?");
  await expectCells(page, { E14: "Hall-o!?" });
});

test("a cell clicked into a formula in the formula bar joins it, and the next entry gets its cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("=1+");
  await clickCell(page, "H19");
  await expect(formulaBar(page)).toHaveValue("=1+H19");
  expect(await focused(page)).toBe("ce-cell-content");
  await typeLine(page, "+2");
  await typeLine(page, "Danach");
  await expectCells(page, { E14: "=1+H19+2", E15: "Danach" });
});

test("on another sheet the typing goes into the cell clicked there", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(page.getByRole("tab", { name: "Tabelle2" })).toHaveAttribute("aria-selected", "true");
  await clickCell(page, "H19");
  await typeLine(page, "Zwei");
  await expectCells(page, { H19: "Zwei" });
  await page.getByRole("tab", { name: "Tabelle1" }).click();
  await expectCells(page, { E14: "Hallo", H19: "" });
});
