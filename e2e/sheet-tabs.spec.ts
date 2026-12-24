import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  upload,
} from "./app";

/** Die Blattleiste auf einem schmalen Handy: Das Blatt, das man sieht, steht auch im Bild. */
test.use({ viewport: { width: 360, height: 740 } });

// 95 %: Am Ende der Leiste bleibt vom gerundeten Scrollen ein Bruchteil eines Pixels übrig.
test("the tab of the sheet shown is in view, after adding one and after opening", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", collectErrors(page));
  const selected = page.getByRole("tab", { selected: true });
  const tabs = page.getByRole("tab");
  for (const count of [3, 4, 5, 6]) {
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(count);
  }
  await expect(selected).toBeInViewport({ ratio: 0.95 });

  // Gespeichert mit dem letzten Blatt im Bild, so geht die Datei auch wieder auf.
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await save(page);
  await page.goto(`/edit/${openFileId(page)}`);
  await expectEditorReady(page, collectErrors(page));
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
  await expect(tabs.first()).not.toBeInViewport({ ratio: 0.95 });

  // Das Handy quer gehalten und zurückgedreht.
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(tabs.first()).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(tabs.last()).toBeInViewport({ ratio: 0.95 });
});
