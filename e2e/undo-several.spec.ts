import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { openAs, openFileId, save, storedDocx } from "./app";
import { canUndo } from "./comments-together";
import { partXml } from "./docx";
import { engineFrame } from "./engine-failure";
import { goTo } from "./sheet";
import { openAlone } from "./sheets-together";
import { test } from "./test";

/**
 * „Rückgängig“ zu zweit, über eingefügte und gelöschte Zeilen und Spalten hinweg: Die Engine überging einen
 * zurückgenommenen Schritt, aber nicht sein Gegenstück, und rechnete fremde Zeilen falsch um. Der alte Wert landete
 * neben seiner Zelle (undo-again.ts).
 */

type Sheet = { getRange2(cell: string): { getValueForEdit(): string } };
type EngineWindow = {
  Asc: { editor: { wbModel: { getActiveWs(): Sheet } } };
  AscCommon: { CollaborativeEditing: { CoHistory: { OwnRanges: object[] } } };
};

const COLUMNS = "ABCDEFGH";
const ROWS = 12;

/** Was in der Kopie einer Seite steht, Formeln als Formeln, ohne die Auswahl zu bewegen. */
const contents = async (page: Page): Promise<string[]> =>
  (await engineFrame(page)).evaluate(
    ([columns, rows]) => {
      const sheet = (window as unknown as EngineWindow).Asc.editor.wbModel.getActiveWs();
      return Array.from({ length: rows }, (_, row) =>
        [...columns].map((column) => sheet.getRange2(`${column}${row + 1}`).getValueForEdit()).join("|"),
      );
    },
    [COLUMNS, ROWS] as const,
  );

/** Wie viele gesendete eigene Schritte sich noch zurücknehmen lassen (common/collaborativeHistory.js). */
const stepsLeft = async (page: Page): Promise<number> =>
  (await engineFrame(page)).evaluate(
    () => (window as unknown as EngineWindow).AscCommon.CollaborativeEditing.CoHistory.OwnRanges.length,
  );

const MENU = ["Zeile einfügen", "Zeile löschen", "Spalte einfügen", "Spalte löschen"] as const;
type Step = { cell: string; text: string } | { cell: string; entry: (typeof MENU)[number] };

/** Ein Schritt, gesendet, bevor der nächste kommt: Was zusammen hinausgeht, nimmt ein Klick zusammen zurück. */
const perform = async (page: Page, step: Step) => {
  const before = await stepsLeft(page);
  await goTo(page, step.cell);
  if ("text" in step) {
    await page.keyboard.type(step.text);
    await page.keyboard.press("Enter");
  } else {
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: step.entry, exact: true }).click();
  }
  await expect.poll(() => stepsLeft(page)).toBe(before + 1);
  await canUndo(page);
};

const undo = async (page: Page) => {
  const before = await stepsLeft(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect.poll(() => stepsLeft(page)).toBe(before - 1);
  await canUndo(page);
};

const openTogether = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  await openAlone(anna, testInfo, "umsatz.xlsx");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await canUndo(anna);
  await anna.bringToFront();
  return ben;
};

/** Macht alle Schritte und nimmt sie einzeln zurück: Jedes Mal muss bei beiden der Stand von davor da sein. */
const expectWayBack = async ([anna, ben]: [Page, Page], steps: Step[]) => {
  const states = [await contents(anna)];
  for (const step of steps) {
    await perform(anna, step);
    states.push(await contents(anna));
  }
  for (const [index, step] of [...steps.entries()].reverse())
    await test.step(`zurück: ${JSON.stringify(step)}`, async () => {
      await undo(anna);
      for (const page of [anna, ben]) await expect.poll(() => contents(page)).toEqual(states[index]);
    });
};

test("undoing step by step goes back the same way, also past inserted and deleted rows and columns", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await expectWayBack(
    [anna, ben],
    [
      { cell: "A5", text: "erst" },
      { cell: "F3", text: "=D7*2" },
      { cell: "A2", entry: "Zeile löschen" },
      { cell: "A4", text: "dann" },
      { cell: "A4", entry: "Zeile löschen" },
      { cell: "A3", entry: "Zeile einfügen" },
      { cell: "B3", text: "neu" },
      { cell: "A1", entry: "Spalte einfügen" },
      { cell: "C5", text: "zuletzt" },
      { cell: "C1", entry: "Spalte löschen" },
    ],
  );
  await expect(anna.getByRole("button", { name: "Rückgängig", exact: true })).toBeDisabled();
  // Zu zweit holt die Engine Zurückgenommenes nicht wieder.
  await expect(anna.getByRole("button", { name: "Wiederholen", exact: true })).toBeDisabled();
  await save(anna);
  const files = await storedDocx(anna, openFileId(anna));
  const sheet = partXml(files, "xl/worksheets/sheet1.xml");
  const strings = [...partXml(files, "xl/sharedStrings.xml").matchAll(/<t[^>]*>([^<]*)/g)];
  const stored = (column: string) =>
    [...sheet.matchAll(new RegExp(`<c r="${column}[2-7]"[^>]*><v>([^<]*)`, "g"))].map(([, value]) => value);
  const months = stored("A").map((index) => strings[Number(index)]?.[1]);
  expect(months).toEqual(["Januar", "Januar", "Februar", "Februar", "März", "März"]);
  expect(stored("D")).toEqual(["450", "1200", "800", "300", "450", "950"]);
});

/** Immer dieselbe Folge zum selben Startwert (Park und Miller). */
const createRandom = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
};

const randomSteps = (seed: number, count: number): Step[] => {
  const random = createRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const cell = `${COLUMNS[random(4)]}${1 + random(7)}`;
    if (random(2) === 0) return { cell, text: `s${seed}n${index}` };
    return { cell, entry: MENU[random(MENU.length)] ?? MENU[0] };
  });
};

for (const seed of [3, 19])
  test(`undoing a random sequence of steps goes back the same way (${seed})`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const ben = await openTogether(anna, browser, testInfo);
    await expectWayBack([anna, ben], randomSteps(seed, 12));
  });

/** Was Ben einfügt oder löscht, bezogen auf die Zeilen, die vor Annas Schritten da waren. */
const withGap = (row: number) => (lines: string[]) =>
  lines.toSpliced(row - 1, 0, "|".repeat(COLUMNS.length - 1));
const without = (row: number) => (lines: string[]) => lines.toSpliced(row - 1, 1);

for (const { own, bens, expected } of [
  { own: "Zeile 4 einfügen", bens: "Zeile 2 einfügen", expected: withGap(2) },
  { own: "Zeile 4 einfügen", bens: "Zeile 7 einfügen", expected: withGap(6) },
  { own: "Zeile 6 einfügen", bens: "Zeile 2 löschen", expected: without(2) },
  { own: "Zeile 4 löschen", bens: "Zeile 5 einfügen", expected: withGap(6) },
  { own: "Zeile 5 löschen", bens: "Zeile 2 einfügen", expected: withGap(2) },
])
  test(`undoing A5 after „${own}“ leaves only what the other person did meanwhile, „${bens}“`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const toStep = (what: string): Step => {
      const [, row, verb] = /^Zeile (\d+) (einfügen|löschen)$/.exec(what) ?? [];
      return { cell: `A${row}`, entry: verb === "löschen" ? "Zeile löschen" : "Zeile einfügen" };
    };
    const ben = await openTogether(anna, browser, testInfo);
    const before = await contents(anna);
    await perform(anna, { cell: "A5", text: "erst" });
    const typed = await contents(anna);
    await perform(anna, toStep(own));
    await expect.poll(() => contents(ben)).toEqual(await contents(anna));
    await ben.bringToFront();
    await perform(ben, toStep(bens));
    await expect.poll(() => contents(anna)).toEqual(await contents(ben));
    await anna.bringToFront();
    for (const state of [typed, before]) {
      await undo(anna);
      // Was unten herausgeschoben ist oder nachrückt, ist leer.
      const wanted = expected(state).slice(0, ROWS - 1);
      for (const page of [anna, ben])
        await expect.poll(async () => (await contents(page)).slice(0, ROWS - 1)).toEqual(wanted);
    }
  });

test("undo changes nothing when the other person has deleted the cell along with the row above", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await perform(anna, { cell: "A6", text: "erst" });
  await expect.poll(() => contents(ben)).toEqual(await contents(anna));
  await ben.bringToFront();
  await perform(ben, { cell: "A5:A6", entry: "Zeile löschen" });
  const left = await contents(ben);
  await expect.poll(() => contents(anna)).toEqual(left);
  await anna.bringToFront();
  await undo(anna);
  for (const page of [anna, ben]) expect(await contents(page)).toEqual(left);
});
