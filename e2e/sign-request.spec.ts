import { join } from "node:path";
import { type Browser, expect, type Page } from "@playwright/test";
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  upload,
} from "./app";
import { violations } from "./axe";
import { cuttableConnection } from "./connection";
import { drawAndFinish, openRequests } from "./signing";
import { test } from "./test";

/**
 * Unterschriften anfordern im PDF-Editor (docs/internals/pdf-signatures.md, „Signatures from others“): Personen eintragen,
 * Felder auf die Seiten setzen, die Links weitergeben; danach unterschreiben die Personen über ihre
 * Links, und das fertige PDF liegt als neue Datei neben dem Original.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const openPdf = async (
  page: Page,
  testInfo: import("@playwright/test").TestInfo,
  path: string,
  name: string,
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, name);
  await openDocument(page, name, errors);
  return { errors, fileId: openFileId(page) };
};

/** Klickt auf die Seite im Dialog, an der Stelle als Anteil der Seite von oben links. */
const clickPage = async (page: Page, x: number, y: number) => {
  const image = page.getByTestId("field-page").locator("img");
  const box = await image.boundingBox();
  if (!box) throw new Error("No page in the dialog.");
  // Über den Locator, der die Stelle in den sichtbaren Teil des Dialogs scrollt.
  await image.click({ position: { x: x * box.width, y: y * box.height } });
};

const drawAndSign = async (browser: Browser, baseURL: string | undefined, link: string) => {
  const guest = await (
    await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" })
  ).newPage();
  await guest.goto(link);
  await drawAndFinish(guest);
};

const inksPerPage = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  return doc
    .getPages()
    .map(
      (page) =>
        (page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
          .map((ref) => doc.context.lookup(ref, PDFDict))
          .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink")).length,
    );
};

test("the owner requests signatures, passes on the links, and gets the signed PDF as a new file", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(240_000);
  const { errors, fileId } = await openPdf(page, testInfo, formular, "formular.pdf");
  await openRequests(page);
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await expect(
    dialog.getByText("Für dieses PDF wurden noch keine Unterschriften angefordert."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();

  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await clickPage(page, 0.7, 0.85);
  await expect(dialog.getByTestId("signature-field")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Dora Engel");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill("dora@example.org");
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await dialog.getByRole("button", { name: "Nächste Seite" }).click();
  await expect(dialog.getByText("Seite 2 von 2")).toBeVisible();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  // Mit der Tastatur verschoben: zwei Hundertstel nach links.
  await dialog.getByRole("button", { name: /^Feld für Dora Engel auf Seite 2/ }).press("ArrowLeft");
  await dialog.getByRole("button", { name: /^Feld für Dora Engel auf Seite 2/ }).press("ArrowLeft");
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  const request = dialog.getByTestId("signature-request");
  await expect(request).toHaveCount(1);
  await expect(request.getByTestId("signature-request-status")).toHaveText("Offen");
  const links = await request
    .locator("[data-sign-link]")
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  expect(links).toHaveLength(2);

  // Die Felder liegen, wo geklickt wurde: die Mitte bei 0,7 × 0,85 der Seite.
  const listed = (await (await page.request.get(`/api/files/${fileId}/signature-requests`)).json()) as Array<{
    signers: Array<{ fields: Array<{ page: number; x: number; y: number; width: number; height: number }> }>;
  }>;
  const [clara, dora] = listed[0]?.signers ?? [];
  const field = clara?.fields[0];
  expect(field?.page).toBe(0);
  expect((field?.x ?? 0) + (field?.width ?? 0) / 2).toBeCloseTo(0.7, 2);
  expect((field?.y ?? 0) + (field?.height ?? 0) / 2).toBeCloseTo(0.85, 2);
  expect(dora?.fields[0]).toMatchObject({ page: 1 });
  expect(dora?.fields[0]?.x).toBeCloseTo(0.75 - 0.15 - 0.02, 3);

  for (const link of links) await drawAndSign(browser, baseURL, link);

  await page.getByRole("button", { name: "Schließen" }).click();
  await openRequests(page);
  await expect(request.getByTestId("signature-request-status")).toHaveText("Fertig");
  // Das Protokoll: wer was tat, ohne IP-Adresse (die speichert der Server nur auf Wunsch); die Gäste öffneten
  // ihre Links ohne Konto.
  const log = dialog.getByTestId("signature-request-log");
  await expect(log).toHaveCount(0);
  await dialog.getByRole("button", { name: "Protokoll" }).click();
  await expect(log.getByRole("listitem")).toContainText([
    "Vorgang angelegt",
    "Link geöffnet: Clara Diehl",
    "Unterschrieben: Clara Diehl",
    "Link geöffnet: Dora Engel",
    "Unterschrieben: Dora Engel",
  ]);
  await expect(log.getByText(/^Prüfsumme/)).toHaveCount(5);
  await expect(log).not.toContainText("IP-Adresse");
  await expect(log.getByText("anfordernden Person")).toHaveCount(0);
  await dialog.getByRole("link", { name: "Unterschriebenes PDF öffnen" }).click();
  await expect(page).toHaveURL(/\/edit\//);
  const resultId = openFileId(page);
  expect(resultId).not.toBe(fileId);
  const signed = new Uint8Array(await (await page.request.get(`/api/files/${resultId}/content`)).body());
  // Hinten die Seite des Prüfberichts, ohne Unterschrift.
  expect(await inksPerPage(signed)).toEqual([1, 1, 0]);
  // Nach jeder Unterschrift hat der Server signiert; die Ansicht prüft es beim Öffnen.
  const notice = page.getByTestId("signature-notice");
  await expect(notice).toContainText("Grund: Nach der Unterschrift von Clara Diehl", { timeout: 60_000 });
  await expect(notice.getByText("Grund: Nach der Unterschrift von Dora Engel")).toContainText(
    /Digital signiert von Schreibzeug am .* Signatur gültig \(selbst ausgestelltes Zertifikat/,
  );
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("shows a turned and cropped page as a reader does", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // 600 × 400 pt, CropBox 50 50 550 350 (500 × 300), um 90° gedreht: ein Leser zeigt 300 × 500.
  const doc = await PDFDocument.create();
  const turned = doc.addPage([600, 400]);
  turned.setCropBox(50, 50, 500, 300);
  turned.setRotation(degrees(90));
  const path = testInfo.outputPath("gedreht.pdf");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, await doc.save());
  await openPdf(page, testInfo, path, "gedreht.pdf");
  await openRequests(page);
  await page.getByRole("button", { name: "Neuer Vorgang …" }).click();
  const image = page.getByTestId("field-page").locator("img");
  await expect(image).toBeVisible();
  const size = await image.evaluate((img) => [
    (img as HTMLImageElement).naturalWidth,
    (img as HTMLImageElement).naturalHeight,
  ]);
  expect((size[0] ?? 0) / (size[1] ?? 1)).toBeCloseTo(300 / 500, 2);
});

test("cancelling a request ends its links", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await openPdf(page, testInfo, formular, "formular.pdf");
  await openRequests(page);
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  const link = await dialog.locator("[data-sign-link]").inputValue();
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  // Erst die Nachfrage; „Nein“ lässt den Vorgang, wie er ist.
  await dialog.getByRole("button", { name: "Nein", exact: true }).click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Offen");
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Abgebrochen");
  await expect(dialog.getByRole("status")).toHaveText("Vorgang abgebrochen; seine Links gelten nicht mehr.");
  await expect(dialog.locator("[data-sign-link]")).toHaveCount(0);
  const guest = await (
    await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" })
  ).newPage();
  await guest.goto(link);
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Link nicht gültig");
});

for (const scheme of ["light", "dark"] as const) {
  test(`the dialog keeps to WCAG 2.2 AA as far as axe checks (${scheme})`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme: scheme });
    await openPdf(page, testInfo, formular, "formular.pdf");
    await openRequests(page);
    expect(await violations(page, "dialog"), "list").toEqual([]);
    await page.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await page.getByRole("button", { name: "Feld hinzufügen" }).click();
    expect(await violations(page, "dialog"), "form").toEqual([]);
    // Auf dem Handy: dieselbe Prüfung, mit Zielgröße der Knöpfe (2.5.8).
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await violations(page, "dialog"), "form on a phone").toEqual([]);
    await page.getByLabel("Name von Person 1").fill("Clara Diehl");
    await page.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
    await page.getByRole("button", { name: "Unterschriften anfordern" }).click();
    await page.getByRole("button", { name: "Protokoll" }).click();
    await expect(page.getByTestId("signature-request-log")).toContainText("Vorgang angelegt");
    expect(await violations(page, "dialog"), "list with the log on a phone").toEqual([]);
  });
}

test("someone the PDF is only shared with does not get to request signatures", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  const { fileId } = await openPdf(page, testInfo, formular, "formular.pdf");
  const editor = {
    name: "Edith Frey",
    email: `edith-${credentialsFor(testInfo).email}`,
    password: "geheim-genug",
  };
  const other = await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" });
  const editorPage = await other.newPage();
  expect((await editorPage.request.post("/api/auth/sign-up/email", { data: editor })).ok()).toBe(true);
  const shared = await page.request.put(`/api/nodes/${fileId}/shares`, {
    data: { email: editor.email, role: "edit" },
  });
  expect(shared.ok()).toBe(true);
  const errors = collectErrors(editorPage);
  await editorPage.goto(`/edit/${fileId}`);
  await expectEditorReady(editorPage, errors);
  await editorPage.getByRole("menubar").getByRole("menuitem", { name: "Kommentieren", exact: true }).click();
  await expect(editorPage.getByRole("menuitem", { name: "Digital signieren …" })).toBeVisible();
  await expect(editorPage.getByRole("menuitem", { name: "Unterschriften anfordern …" })).toHaveCount(0);
});

test("says at each person what is missing, and focuses the first gap", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openPdf(page, testInfo, formular, "formular.pdf");
  await openRequests(page);
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@");
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(
    dialog.getByText("Person 1: Die E-Mail-Adresse ist nicht gültig. Ohne Adresse lass das Feld leer."),
  ).toBeVisible();
  await expect(dialog.getByLabel("E-Mail-Adresse von Person 1")).toBeFocused();
  await expect(dialog.getByLabel("E-Mail-Adresse von Person 1")).toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await expect(dialog.getByText("Person 1: Setze mindestens ein Feld auf eine Seite.")).toBeVisible();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(dialog.getByTestId("signature-request-notice")).toHaveText(
    "Vorgang angelegt. Gib die Links unten weiter.",
  );
});

/**
 * Ein schwarzes Quadrat oben links der ungedrehten Seite (600 × 400), um `rotation` im Uhrzeigersinn
 * gedreht (Tabelle 30): welche Ecken des Seitenbilds im Dialog dunkel und welche weiß sind.
 */
const cornersOf = async (page: Page, testInfo: import("@playwright/test").TestInfo, rotation: number) => {
  const doc = await PDFDocument.create();
  const turned = doc.addPage([600, 400]);
  turned.drawRectangle({ x: 0, y: 300, width: 100, height: 100 });
  turned.setRotation(degrees(rotation));
  const path = testInfo.outputPath("ecke.pdf");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, await doc.save());
  await openPdf(page, testInfo, path, "ecke.pdf");
  await openRequests(page);
  await page.getByRole("button", { name: "Neuer Vorgang …" }).click();
  const image = page.getByTestId("field-page").locator("img");
  await expect(image).toBeVisible();
  const corners = await image.evaluate((img) => {
    const picture = img as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext("2d");
    context?.drawImage(picture, 0, 0);
    const at = (x: number, y: number) =>
      context?.getImageData(x * canvas.width, y * canvas.height, 1, 1).data[0] ?? 255;
    return {
      topLeft: at(0.05, 0.05),
      topRight: at(0.95, 0.05),
      bottomLeft: at(0.05, 0.95),
      bottomRight: at(0.95, 0.95),
    };
  });
  return Object.fromEntries(
    Object.entries(corners).map(([corner, red]) => [
      corner,
      red < 80 ? "dark" : red > 200 ? "white" : "grey",
    ]),
  );
};

for (const [rotation, corner] of [
  [90, "topRight"],
  [180, "bottomRight"],
  [270, "bottomLeft"],
] as const) {
  test(`turns a page as a reader does, top left goes ${corner} at ${rotation} degrees`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const white = { topLeft: "white", topRight: "white", bottomLeft: "white", bottomRight: "white" };
    expect(await cornersOf(page, testInfo, rotation)).toEqual({ ...white, [corner]: "dark" });
  });
}

test("offers a page inserted since the PDF was opened as a white page to place fields on", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await openPdf(page, testInfo, formular, "formular.pdf");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Seiten", exact: true }).click();
  await page.getByRole("menuitem", { name: /Leere Seite danach/ }).click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 3/);
  await openRequests(page);
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByRole("button", { name: "Nächste Seite" }).click();
  await expect(dialog.getByText("Seite 2 von 3")).toBeVisible();
  const blank = dialog.getByRole("img", { name: /^Seite 2:/ });
  await expect(blank).toBeVisible();
  await blank.click();
  await expect(dialog.getByTestId("signature-field")).toHaveCount(1);
});

test("asks for signatures in order, the second person signs once the first has", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(240_000);
  await openPdf(page, testInfo, formular, "formular.pdf");
  await openRequests(page);
  const dialog = page.getByRole("dialog", { name: "Unterschriften anfordern" });
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await clickPage(page, 0.3, 0.6);
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Dora Engel");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill("dora@example.org");
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await clickPage(page, 0.7, 0.85);
  await dialog.getByLabel("Der Reihe nach unterschreiben, Person 1 zuerst").check();
  await expect(dialog.getByRole("button", { name: "Person 1 nach oben" })).toBeDisabled();
  // Mit der Tastatur: Dora nach vorn; Fokus und gewählte Person wandern mit, ein Screenreader hört es.
  await dialog.getByRole("button", { name: "Person 2 nach oben" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Name von Person 1")).toHaveValue("Dora Engel");
  await expect(dialog.getByLabel("Felder für Person 1", { exact: true })).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Person 1 nach unten" })).toBeFocused();
  await expect(dialog.getByRole("status").filter({ hasText: "Dora" })).toHaveText(
    "Dora Engel steht jetzt an Stelle 1.",
  );
  expect(await violations(page, "dialog"), "form in order").toEqual([]);
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  const request = dialog.getByTestId("signature-request");
  await expect(request).toContainText("der Reihe nach");
  await expect(request.getByRole("listitem").filter({ hasText: "Dora Engel" })).toContainText(
    "ist an der Reihe",
  );
  await expect(request.getByRole("listitem").filter({ hasText: "Clara Diehl" })).toContainText("wartet");
  const [doraLink, claraLink] = await request
    .locator("[data-sign-link]")
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  if (!doraLink || !claraLink) throw new Error("Two links expected.");

  const clara = await (
    await browser.newContext({ ...(baseURL ? { baseURL } : {}), locale: "de-DE" })
  ).newPage();
  await clara.goto(claraLink);
  await expect(clara.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await expect(clara.getByTestId("signing-waiting")).toHaveText(
    /^Vor dir unterschreibt noch eine Person\. Öffne diesen Link wieder, wenn .+ dir sagt, dass du an der Reihe bist\.$/,
  );
  // Gesperrt, aber mit der Tastatur erreichbar und mit dem Grund (WCAG 1.3.1, 3.3.2); ein Klick tut nichts.
  const early = clara.getByRole("button", { name: "Unterschreiben …" });
  await expect(early).toHaveAttribute("aria-disabled", "true");
  await expect(early).toHaveAccessibleDescription(/^Vor dir unterschreibt noch eine Person\./);
  await early.focus();
  await expect(early).toBeFocused();
  await early.click({ force: true });
  await expect(clara.getByRole("dialog")).toHaveCount(0);

  await drawAndSign(browser, baseURL, doraLink);
  await drawAndSign(browser, baseURL, claraLink);
  await page.getByRole("button", { name: "Schließen" }).click();
  await openRequests(page);
  await expect(request.getByTestId("signature-request-status")).toHaveText("Fertig");
});

test("does not freeze a version saved elsewhere, whose pages the owner does not see", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const { fileId } = await openPdf(page, testInfo, formular, "formular.pdf");
  const dialog = await openRequests(page);
  // Anderswo gespeichert, während der Dialog hier offen ist und nichts ungespeichert: eine Seite. Den Editor öffnet
  // die App erst neu, wenn der Dialog zu ist.
  const other = await PDFDocument.create();
  other.addPage([600, 400]).drawRectangle({ x: 0, y: 300, width: 100, height: 100 });
  const saved = await page.request.put(`/api/files/${fileId}/content`, {
    data: Buffer.from(await other.save()),
    headers: { "content-type": "application/octet-stream" },
  });
  expect(saved.ok()).toBe(true);
  const newest = ((await saved.json()) as { version: number }).version;
  expect(newest).toBeGreaterThan(1);

  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByRole("alert")).toContainText("außerhalb des Editors gespeichert");
  // Die Seiten im Dialog kamen aus dem Editor (formular.pdf, zwei Seiten); die neuere Version mit
  // einer Seite hat der Eigentümer nie gesehen, also darf kein Vorgang sie einfrieren.
  const listed = (await (await page.request.get(`/api/files/${fileId}/signature-requests`)).json()) as Array<{
    version: number;
  }>;
  expect(listed.map((request) => request.version)).not.toContain(newest);

  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 1$/, { timeout: 60_000 });
});

for (const { when, isBack, why } of [
  { when: "while the connection is lost", isBack: false, why: "Verbindung unterbrochen" },
  { when: "after the connection came back", isBack: true, why: "Seite neu laden" },
])
  test(`does not freeze a version saved elsewhere ${when}, whose pages the owner does not see`, async ({
    page,
    browser,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    const { fileId } = await openPdf(page, testInfo, formular, "formular.pdf");
    await openAs(browser, page.url(), testInfo);
    await connection.cut();
    const other = await PDFDocument.create();
    other.addPage([600, 400]);
    const data = Buffer.from(await other.save());
    expect((await page.request.put(`/api/files/${fileId}/content`, { data })).ok()).toBe(true);
    await page.bringToFront();
    if (isBack) {
      connection.allow();
      await expect(page.getByTestId("editor-status")).toHaveText("Seite neu laden", { timeout: 40_000 });
    }
    const dialog = await openRequests(page);
    await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await expect(dialog.getByRole("alert")).toContainText(why);
  });

test("a request filled in before someone saved elsewhere is refused, and what was filled in stays", async ({
  page,
}, testInfo) => {
  const { fileId } = await openPdf(page, testInfo, formular, "formular.pdf");
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  const content = await (await page.request.get(`/api/files/${fileId}/content`)).body();
  expect((await page.request.put(`/api/files/${fileId}/content`, { data: content })).ok()).toBe(true);
  await expect(page.getByTestId("editor-status")).toHaveText("Seite neu laden");
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Fordere die Unterschriften noch einmal an");
  await expect(dialog.getByLabel("Name von Person 1")).toHaveValue("Clara Diehl");
});

test("once the request is there, the dialog says so while the list still loads", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, formular, "formular.pdf");
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/signature-requests", async (route) => {
    if (route.request().method() === "GET") await held;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(dialog.getByRole("button", { name: "Neuer Vorgang …" })).toBeVisible();
  // Kürzer als die 6 Sekunden, nach denen die Ansage abläuft.
  await expect(dialog.getByTestId("signature-request-notice")).toContainText("angelegt", { timeout: 4_000 });
  release();
});
