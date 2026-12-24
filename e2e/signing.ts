import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type Route, type TestInfo } from "@playwright/test";
import { credentialsFor, signUp } from "./app";

/** Schritte rund um Unterschriften, die mehrere Specs brauchen (docs/pdf.md, „Signatures from others“). */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** So lang wie die längste Meldung, die der Server beim Signieren gibt. */
export const REASON =
  "Der Server kann gerade nicht signieren: Sein Zertifikat gilt nicht (mehr). Gespeichert wurde nichts. Die Verwaltung des Servers muss das Zertifikat erneuern.";

/** Beantwortet eine Anfrage mit einem Fehler des Servers. */
export const refuse = (route: Route) =>
  route.fulfill({
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({ error: { kind: "internal", message: REASON } }),
  });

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

/** Öffnet einen frischen Link zum Unterschreiben und wartet, bis das PDF offen ist. */
export const openSignPage = async (page: Page, testInfo: TestInfo) => {
  await signUp(page, credentialsFor(testInfo));
  const uploaded = await page.request.post("/api/files", {
    multipart: {
      file: { name: "Vertrag.pdf", mimeType: "application/pdf", buffer: readFileSync(formular) },
    },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const created = await page.request.post(`/api/files/${file.id}/signature-requests`, {
    data: {
      version: file.version,
      days: 7,
      signers: [
        {
          name: "Clara Diehl",
          email: "clara@example.org",
          fields: [{ page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }],
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const request = (await created.json()) as { signers: [{ token: string }] };
  await page.goto(`/sign/${request.signers[0].token}`);
  await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
};

/** Öffnet einen frischen Link zum Unterschreiben, dann den Dialog, und zeichnet einen Strich. */
export const openSignDialog = async (page: Page, testInfo: TestInfo) => {
  await openSignPage(page, testInfo);
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  const pad = await dialog.getByTestId("signature-pad").boundingBox();
  if (!pad) throw new Error("No signature pad.");
  await page.mouse.move(pad.x + 40, pad.y + 60);
  await page.mouse.down();
  await page.mouse.move(pad.x + 200, pad.y + 30, { steps: 8 });
  await page.mouse.up();
  return { dialog, finish: dialog.getByRole("button", { name: "Unterschreiben und abschließen" }) };
};
