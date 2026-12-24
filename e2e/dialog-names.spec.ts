import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { openOwnFolder, row, rowAction, upload } from "./app";

/** Lange Namen ohne Leerstelle in Dialogen, und die Zeilen im Dialog „Versionen“ (#388, ui/dialog.tsx). */

const LONG = `${"Rahmenvertrag_Wartung_".repeat(9)}.docx`;

/** Eine Datei mit drei Versionen: Nummer 1 wird behalten, 3 ist die aktuelle. */
const uploadVersions = async (page: Page, testInfo: TestInfo, name: string) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  const renamed = await page.request.patch(`/api/nodes/${id}`, { data: { name } });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  for (let version = 2; version <= 3; version += 1) {
    const data = await readFile("test-files/hello.docx");
    expect((await page.request.put(`/api/files/${id}/content`, { data })).ok()).toBe(true);
  }
  await page.reload();
};

for (const width of [360, 320])
  test(`no dialog scrolls sideways for a long name (${width} px)`, async ({ page }, testInfo) => {
    await uploadVersions(page, testInfo, LONG);
    await page.setViewportSize({ width, height: 740 });
    for (const action of ["Umbenennen", "Verschieben", "Versionen"]) {
      await rowAction(page, LONG, action);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading")).toBeVisible();
      const over = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect.soft(over, action).toBe(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

for (const width of [360, 320])
  test(`in the list of versions no text runs under a button (${width} px)`, async ({ page }, testInfo) => {
    await uploadVersions(page, testInfo, "hello.docx");
    await page.setViewportSize({ width, height: 740 });
    await rowAction(page, "hello.docx", "Versionen");
    await page.getByRole("button", { name: "Version 1 behalten" }).click();
    await expect(page.locator('[data-version="1"]')).toContainText("behalten");
    for (const number of [1, 2, 3]) {
      const covered = await page.locator(`[data-version="${number}"]`).evaluate((item) => {
        const controls = [...item.querySelectorAll("a, button")].map((each) => each.getBoundingClientRect());
        return [...item.querySelectorAll("span.whitespace-nowrap")]
          .filter((text) => {
            const box = text.getBoundingClientRect();
            return controls.some(
              (each) =>
                box.left < each.right &&
                each.left < box.right &&
                box.top < each.bottom &&
                each.top < box.bottom,
            );
          })
          .map((text) => text.textContent);
      });
      expect.soft(covered, `Version ${number}`).toEqual([]);
    }
  });
