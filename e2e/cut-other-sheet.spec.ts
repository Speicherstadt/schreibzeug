import { expect } from "@playwright/test";
import { openAs } from "./app";
import { canUndo } from "./comments-together";
import { formulaBar, goTo } from "./sheet";
import { addSheet, openAlone, tabs } from "./sheets-together";
import { test } from "./test";

/** Für beide Blätter fragt die Engine nach einer Sperre, einmal mit `true` statt einer Funktion (refused-cell.ts). */
test("a cell cut on one sheet and pasted on another moves for both people, and work goes on", async ({
  page: anna,
  browser,
  context,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openAlone(anna, testInfo, "umsatz.xlsx");
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await canUndo(anna);
  await addSheet(anna);
  await expect(tabs(ben)).toHaveCount(2);
  const first = anna.getByRole("tab", { name: "Umsatz" });
  const second = anna.getByRole("tab", { name: "Tabelle1" });

  await anna.bringToFront();
  await first.click();
  await goTo(anna, "A5");
  await expect(formulaBar(anna)).toHaveValue("Februar");
  await anna.keyboard.press("ControlOrMeta+x");
  await second.click();
  await goTo(anna, "B2");
  await anna.keyboard.press("ControlOrMeta+v");
  await expect(formulaBar(anna)).toHaveValue("Februar");
  await canUndo(anna);
  await goTo(anna, "B3");
  await anna.keyboard.type("danach");
  await anna.keyboard.press("Enter");

  for (const person of [ben, anna]) {
    await person.bringToFront();
    for (const [sheet, cell, text] of [
      ["Tabelle1", "B3", "danach"],
      ["Tabelle1", "B2", "Februar"],
      ["Umsatz", "A5", ""],
    ] as const) {
      await person.getByRole("tab", { name: sheet }).click();
      await expect(async () => {
        await goTo(person, "A1");
        await goTo(person, cell);
        await expect(formulaBar(person)).toHaveValue(text, { timeout: 1_000 });
      }).toPass({ timeout: 20_000 });
    }
  }
});
