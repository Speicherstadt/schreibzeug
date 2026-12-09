import { expect, type Page } from "@playwright/test";

/** Schritte rund um Unterschriften, die mehrere Specs brauchen (docs/pdf.md, „Signatures from others“). */

/** Öffnet „Unterschriften anfordern“ im PDF-Editor und gibt den Dialog zurück. */
export const openRequests = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Kommentieren", exact: true }).click();
  await page.getByRole("menuitem", { name: "Unterschriften anfordern …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Auf der Seite hinter einem Link: warten, bis das PDF offen ist, zeichnen und abschließen. */
export const drawAndFinish = async (page: Page) => {
  await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const pad = await page.getByTestId("signature-pad").boundingBox();
  if (!pad) throw new Error("No signature pad.");
  await page.mouse.move(pad.x + 40, pad.y + 100);
  await page.mouse.down();
  await page.mouse.move(pad.x + 200, pad.y + 60, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Unterschreiben und abschließen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");
};
