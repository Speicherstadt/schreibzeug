import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createFolder, openOwnFolder, row, rowAction, rowMenuButton, upload } from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const rows = (page: Page) => page.getByTestId("node-table").locator("tbody tr");

/** Wie die Rückkehr in den Tab nach einer Minute: Die Listen sind veraltet (main.tsx, staleTime) und laden neu. */
const returnToTab = async (page: Page) => {
  await page.clock.setSystemTime(Date.now() + 60_000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
};

const COPY = "hello (Kopie).docx";

/**
 * Nach „Geändert“ sortiert, die Kopie oben. `overtake` macht hello.docx über die API zur neuesten:
 * React lässt deren Zeile stehen und verschiebt die der Kopie, an der im Test der Dialog hängt.
 */
const openListByChange = async (page: Page) => {
  await upload(page, helloDocx, "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  await rowAction(page, "hello.docx", "Kopie erstellen");
  await expect(row(page, COPY)).toBeVisible();
  await page.getByRole("button", { name: "Geändert" }).click();
  await expect(rows(page).first()).toHaveAttribute("data-node", COPY);
  return {
    overtake: async () => {
      const saved = await page.request.put(`/api/files/${id}/content`, { data: Buffer.from("neu") });
      expect(saved.ok()).toBe(true);
      await returnToTab(page);
      await expect(rows(page).last()).toHaveAttribute("data-node", COPY);
    },
  };
};

const isModal = (page: Page) => page.locator("dialog[open]").evaluate((dialog) => dialog.matches(":modal"));

test.describe("dialogs of the file list", () => {
  for (const action of ["Umbenennen", "Verschieben", "Versionen"])
    test(`„${action}“ stays modal while the list reorders behind it`, async ({ page }, testInfo) => {
      await openOwnFolder(page, testInfo);
      const { overtake } = await openListByChange(page);
      await rowAction(page, COPY, action);
      await expect(page.getByRole("dialog")).toBeVisible();
      if (action === "Umbenennen") await page.getByLabel("Neuer Name").fill("Halb getippt");

      await overtake();
      expect(await isModal(page)).toBe(true);
      if (action === "Umbenennen") await expect(page.getByLabel("Neuer Name")).toHaveValue("Halb getippt");

      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(rowMenuButton(page, COPY)).toBeFocused();
    });

  test("„Teilen“ stays modal while the list reorders behind it", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    const { overtake } = await openListByChange(page);
    const share = row(page, COPY).getByRole("button", { name: `${COPY} teilen` });
    await share.click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await overtake();
    expect(await isModal(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(share).toBeFocused();
  });

  test("takes no file dropped while a dialog is open", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Ablage");
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/files")) uploads.push(request.url());
    });
    /** Zieht eine Datei über das Element und lässt sie los; sagt, ob die Seite den Browser davon abhält, sie zu öffnen. */
    const drop = (selector: string) =>
      page.locator(selector).evaluate((target) => {
        const data = new DataTransfer();
        data.items.add(new File(["Text"], "abgelegt.txt", { type: "text/plain" }));
        const fire = (type: string) => {
          const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
          target.dispatchEvent(event);
          return event.defaultPrevented;
        };
        return { over: fire("dragover"), dropped: fire("drop") };
      });

    await rowAction(page, "Ablage", "Umbenennen");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await drop("dialog[open]")).toEqual({ over: true, dropped: true });
    await expect(page.getByText("Zum Hochladen loslassen")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(uploads).toEqual([]);

    expect(await drop('[data-testid="node-table"]')).toEqual({ over: true, dropped: true });
    await expect(row(page, "abgelegt.txt")).toBeVisible();
    expect(uploads).toHaveLength(1);
  });

  test("shows no drop area while a file is held over a dialog", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Ablage");
    /** Hält eine Datei über das Element, ohne sie loszulassen: `drop` nähme die Fläche selbst wieder weg. */
    const hold = (selector: string) =>
      page.locator(selector).evaluate((target) => {
        const data = new DataTransfer();
        data.items.add(new File(["Text"], "gehalten.txt", { type: "text/plain" }));
        target.dispatchEvent(
          new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      });
    const dropArea = page.getByText("Zum Hochladen loslassen");

    await rowAction(page, "Ablage", "Umbenennen");
    await expect(page.getByRole("dialog")).toBeVisible();
    await hold("dialog[open]");
    // Die Fläche käme erst mit dem nächsten Bild; zwei Bilder später stünde sie da.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
    );
    await expect(dropArea).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await hold('[data-testid="node-table"]');
    await expect(dropArea).toBeVisible();
  });
});
