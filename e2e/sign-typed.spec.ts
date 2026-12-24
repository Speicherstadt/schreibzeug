import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { collectErrors, credentialsFor, openDocument, openOwnFolder, signUp, upload } from "./app";
import { violations } from "./axe";
import { REASON, refuse } from "./signing";

/**
 * Die Unterschrift tippen statt zeichnen (docs/pdf.md, „Signing“): Der Name wird zu Strichen und geht
 * denselben Weg ins PDF wie eine Zeichnung, über den Link ohne Konto und im PDF-Editor.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** Fordert eine Unterschrift an und öffnet ihren Link; gibt zurück, wie man das PDF des Vorgangs liest. */
const openLink = async (page: Page, testInfo: TestInfo) => {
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
          name: "Zoë Müller-Łoś",
          email: "zoe@example.org",
          fields: [{ page: 1, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }],
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const request = (await created.json()) as { id: string; signers: [{ token: string }] };
  await page.goto(`/sign/${request.signers[0].token}`);
  await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  return async () =>
    new Uint8Array(await (await page.request.get(`/api/signature-requests/${request.id}/content`)).body());
};

/** Je Ink-Anmerkung die Zahl ihrer Striche, und ob das PDF eine Schrift dazubekam. */
const inksOf = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  return doc
    .getPages()
    .flatMap((page) => page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => doc.context.lookup(ref, PDFDict))
    .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink"))
    .map((annot) => annot.lookup(PDFName.of("InkList"), PDFArray).size());
};

test("someone types their name with the keyboard alone, and it lands in the PDF as strokes", async ({
  page,
}, testInfo) => {
  const content = await openLink(page, testInfo);
  await page.getByRole("button", { name: "Unterschreiben …" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  await expect(dialog.getByRole("radio", { name: "Zeichnen" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "Tippen" })).toBeChecked();
  await expect(dialog.getByTestId("signature-pad")).toBeHidden();
  await expect(dialog.getByText("Tippe deinen Namen.")).toBeVisible();
  const finish = dialog.getByRole("button", { name: "Unterschreiben und abschließen" });
  await expect(finish).toBeDisabled();

  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.type("Zoë Müller-Łoś");
  await expect(
    dialog.getByRole("img", { name: "Vorschau der Unterschrift" }).locator("polyline"),
  ).not.toHaveCount(0);
  // Enter im Feld schließt nicht versehentlich ab: Danach gilt der Link nicht mehr.
  await page.keyboard.press("Enter");
  await expect(finish).toBeEnabled();
  await finish.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unterschrieben");

  const [strokes, ...others] = await inksOf(await content());
  expect(others).toEqual([]);
  // Am Bild gezählt: 12 Buchstaben und ein Bindestrich, manche aus zwei Strichen, dazu die Akzente.
  expect(strokes).toBe(23);
});

test("a name without letters in the script says so and is not signed with a gap", async ({
  page,
}, testInfo) => {
  await openLink(page, testInfo);
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  await dialog.getByText("Tippen", { exact: true }).click();
  const name = dialog.getByLabel("Name", { exact: true });
  await name.fill("Wang 王小明");
  await expect(dialog.getByRole("alert")).toContainText("王 小 明");
  await expect(name).toHaveAccessibleDescription(/王 小 明/);
  await expect(dialog.locator("polyline")).toHaveCount(0);
  const finish = dialog.getByRole("button", { name: "Unterschreiben und abschließen" });
  await expect(finish).toBeDisabled();

  // Ein zu langer Name wird nicht abgeschnitten, sondern abgelehnt; „Löschen“ führt zurück ins Feld.
  await name.fill("ü".repeat(61));
  await expect(name).toHaveValue("ü".repeat(61));
  await expect(dialog.getByRole("alert")).toContainText("zu lang");
  await expect(finish).toBeDisabled();
  await dialog.getByRole("button", { name: "Löschen" }).click();
  await expect(name).toHaveValue("");
  await expect(name).toBeFocused();

  // Zeichnen geht weiter, und eine Zeichnung übersteht den Blick auf „Tippen“.
  await dialog.getByText("Zeichnen", { exact: true }).click();
  const pad = await dialog.getByTestId("signature-pad").boundingBox();
  if (!pad) throw new Error("No signature pad.");
  await page.mouse.move(pad.x + 40, pad.y + 100);
  await page.mouse.down();
  await page.mouse.move(pad.x + 200, pad.y + 60, { steps: 8 });
  await page.mouse.up();
  await expect(finish).toBeEnabled();
  await dialog.getByText("Tippen", { exact: true }).click();
  await expect(finish).toBeDisabled();
  await dialog.getByText("Zeichnen", { exact: true }).click();
  await expect(finish).toBeEnabled();
  await dialog.getByRole("button", { name: "Löschen" }).click();
  await expect(finish).toBeDisabled();
});

test("while the typed signature is on its way, the dialog shows what was sent, and a refusal frees it", async ({
  page,
}, testInfo) => {
  await openLink(page, testInfo);
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  await dialog.getByText("Tippen", { exact: true }).click();
  const name = dialog.getByLabel("Name", { exact: true });
  await name.fill("Zoë");
  const answer = Promise.withResolvers<void>();
  await page.route("**/api/sign/*/sign", async (route) => {
    await answer.promise;
    await refuse(route);
  });
  await dialog.getByRole("button", { name: "Unterschreiben und abschließen" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Wird gesendet …");
  // Was jetzt noch dazukäme, stünde im Dialog, aber nicht im PDF.
  await name.focus();
  await page.keyboard.type("Müller");
  await dialog.getByRole("button", { name: "Löschen" }).click({ force: true });
  await dialog.getByText("Zeichnen", { exact: true }).click({ force: true });
  await expect(name).toHaveValue("Zoë");
  await expect(dialog.getByRole("radio", { name: "Tippen" })).toBeChecked();
  answer.resolve();

  await expect(dialog.getByRole("alert")).toHaveText(REASON);
  await name.fill("Zoë Müller");
  await expect(name).toHaveValue("Zoë Müller");
  await dialog.getByText("Zeichnen", { exact: true }).click();
  await expect(dialog.getByTestId("signature-pad")).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`typing (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test("keeps to WCAG 2.2 AA as far as axe checks, also with a message", async ({ page }, testInfo) => {
      await openLink(page, testInfo);
      await page.getByRole("button", { name: "Unterschreiben …" }).click();
      const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
      await dialog.getByText("Tippen", { exact: true }).click();
      for (const text of ["Zoë", "Zoë 王"]) {
        await dialog.getByLabel("Name", { exact: true }).fill(text);
        expect(await violations(page, "dialog")).toEqual([]);
      }
    });
  });
}

test("on a small phone both choices and the field are a finger's size, and nothing runs over", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openLink(page, testInfo);
  await page.getByRole("button", { name: "Unterschreiben …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  await dialog.getByText("Tippen", { exact: true }).click();
  const field = dialog.getByLabel("Name", { exact: true });
  await field.fill("Maximiliane Freifrau von Müller-Lüdenscheidt");
  const boxes = [
    dialog.getByText("Zeichnen", { exact: true }),
    dialog.getByText("Tippen", { exact: true }),
    field,
  ];
  for (const box of boxes) expect((await box.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  // Unter 16 px vergrößert Safari auf dem iPhone die Seite, sobald das Feld den Fokus hat.
  expect(await field.evaluate((input) => getComputedStyle(input).fontSize)).toBe("16px");
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("in the PDF editor a typed name is inserted, and offered as the last signature", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const open = () =>
    page
      .getByRole("toolbar", { name: "PDF-Werkzeuge" })
      .getByRole("button", { name: "Unterschreiben", exact: true })
      .click();
  await open();
  const dialog = page.getByRole("dialog", { name: "Unterschreiben" });
  await dialog.getByText("Tippen", { exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Jörg Groß");
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(dialog).toHaveCount(0);
  await open();
  await expect(dialog.getByRole("button", { name: "Letzte Unterschrift" })).toBeVisible();
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
