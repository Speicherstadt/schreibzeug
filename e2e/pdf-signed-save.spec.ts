import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { checkSignatures, readIdentity, signPdf } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  downloadWithName,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signUp,
  storedDocx,
  upload,
} from "./app";
import { cuttableConnection } from "./connection";
import { openField, pagePoint, typeIntoField } from "./pdf-page";
import { openRequests } from "./signing";
import { test } from "./test";

/**
 * Ein signiertes PDF ändern und speichern (#726). x2t hängt die Änderung an die Datei an: Die Signaturfelder
 * bleiben, wie sie sind, und keine Signatur steht danach als gültig da. Ohne Änderung bleibt die Datei gleich.
 */

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../test-files/formular.pdf")));
const NAME = { name: "name", at: [240, 716] } as const;
const EXTENDED = "Nach dem Signieren wurde das PDF ergänzt; die Signatur deckt das nicht ab.";
/** Was `checkSignatures` zu einer unversehrten Signatur sagt, nach der etwas dazukam. */
const extended = { intact: true, coversWholeFile: false };

/** Wie „Digital signieren …“ es tut (use-digital-signing.tsx), je Grund eine Signatur. */
const signed = async (pdf: Uint8Array, ...reasons: string[]): Promise<Uint8Array> => {
  const [reason, ...rest] = reasons;
  if (!reason) return pdf;
  const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
  if (!identity.ok) throw new Error("No identity.");
  const result = await signPdf(pdf, identity.value, { reason, date: new Date() });
  if (!result.ok) throw new Error("Not signed.");
  return signed(result.value, ...rest);
};

/** Sichtbare, noch leere Signaturfelder, wie andere Programme sie anlegen: ohne und mit Aussehen, eines als Kind. */
const withEmptyFields = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.load(formular);
  const { context } = pdf;
  const page = pdf.getPage(0);
  const look = context.register(
    context.stream("0 0 200 40 re S", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 200, 40] }),
  );
  const widget = (y: number, rest: Record<string, unknown>) =>
    context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Widget",
        Rect: [300, y, 500, y + 40],
        F: 4,
        P: page.ref,
        ...rest,
      } as never),
    );
  const plain = widget(100, { FT: "Sig", T: PDFString.of("Kunde") });
  const drawn = widget(200, { FT: "Sig", T: PDFString.of("Firma"), AP: { N: look } });
  const kid = widget(300, {});
  const parent = context.register(context.obj({ FT: "Sig", T: PDFString.of("Zeuge"), Kids: [kid] }));
  context.lookup(kid, PDFDict).set(PDFName.of("Parent"), parent);
  for (const ref of [plain, drawn, kid]) page.node.lookup(PDFName.of("Annots"), PDFArray).push(ref);
  const form = pdf.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  for (const ref of [plain, drawn, parent]) form.lookup(PDFName.of("Fields"), PDFArray).push(ref);
  return pdf.save();
};

/** Die Signaturfelder, wie sie in der Datei stehen, mit dem, worauf sie zeigen. */
const signatureFields = async (bytes: Uint8Array): Promise<string[]> => {
  const { catalog, context } = await PDFDocument.load(bytes);
  const fields = catalog.lookup(PDFName.of("AcroForm"), PDFDict).lookup(PDFName.of("Fields"), PDFArray);
  return fields
    .asArray()
    .map((ref) => context.lookup(ref, PDFDict))
    .filter((field) => field.get(PDFName.of("FT")) === PDFName.of("Sig"))
    .map((field) =>
      [
        field,
        field.lookup(PDFName.of("V")),
        field.lookupMaybe(PDFName.of("Kids"), PDFArray)?.lookup(0),
      ].join(),
    );
};

const nameIn = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getForm().getTextField("name").getText();
const rotationOf = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPage(0).getRotation().angle;

const openPdf = async (page: Page, testInfo: TestInfo, pdf: Uint8Array) => {
  const errors = collectErrors(page);
  const path = testInfo.outputPath("vertrag.pdf");
  await writeFile(path, pdf);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "vertrag.pdf");
  await openDocument(page, "vertrag.pdf", errors);
  return errors;
};

const stored = (page: Page) => storedDocx(page, openFileId(page));

const fillName = async (page: Page, text: string) => {
  await openField(page, NAME);
  await typeIntoField(page, "name", text);
  await page.keyboard.press("Enter");
};

const rotate = (page: Page) =>
  page
    .getByRole("toolbar", { name: "PDF-Werkzeuge" })
    .getByRole("button", { name: "Seite nach rechts drehen" })
    .click();

const downloadPdf = async (page: Page): Promise<Uint8Array> => {
  const { file } = await downloadWithName(page, () =>
    page.getByRole("button", { name: "Herunterladen", exact: true }).click(),
  );
  return new Uint8Array(await readFile(await file.path()));
};

const chooseMenu = async (page: Page, menu: string, item: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

/** „Digital signieren …“ mit einem eigenen Zertifikat; gibt den Dialog zurück, in dem eine Absage steht. */
const signDigitally = async (page: Page, name: string) => {
  await chooseMenu(page, "Kommentieren", "Digital signieren …");
  const dialog = page.getByRole("dialog", { name: "Digital signieren" });
  await dialog.getByLabel("Zertifikat (.p12 oder .pfx)").setInputFiles({
    name: "zertifikat.p12",
    mimeType: "application/x-pkcs12",
    buffer: Buffer.from(makeP12(name, "geheim")),
  });
  await dialog.getByLabel("Passwort des Zertifikats").fill("geheim");
  await dialog.getByRole("button", { name: "Signieren" }).click();
  return dialog;
};

/** Öffnet das PDF, das der Server nach der Unterschrift über einen Link signiert hat. */
const openSignedByServer = async (page: Page, testInfo: TestInfo) => {
  await signUp(page, credentialsFor(testInfo));
  const uploaded = await page.request.post("/api/files", {
    multipart: {
      file: { name: "Vertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from(formular) },
    },
  });
  const { id, version } = (await uploaded.json()) as { id: string; version: number };
  const fields = [{ page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }];
  const requests = `/api/files/${id}/signature-requests`;
  const created = await page.request.post(requests, {
    data: { version, days: 7, signers: [{ name: "Clara Diehl", fields }] },
  });
  const { signers } = (await created.json()) as { signers: [{ token: string }] };
  const answer = await page.request.post(`/api/sign/${signers[0].token}/sign`, {
    headers: { origin: testInfo.project.use.baseURL ?? "" },
    data: {
      strokes: [
        [
          { x: 0, y: 0 },
          { x: 80, y: 30 },
        ],
      ],
    },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
  const [request] = (await (await page.request.get(requests)).json()) as [{ resultFileId: string }];
  await page.goto(`/edit/${request.resultFileId}`);
  const errors = collectErrors(page);
  await expectEditorReady(page, errors);
  return errors;
};

for (const { signer, open } of [
  { signer: "the server", open: openSignedByServer },
  {
    signer: "a certificate of one's own",
    open: async (page: Page, testInfo: TestInfo) =>
      openPdf(page, testInfo, await signed(formular, "Auftrag")),
  },
])
  test(`a PDF signed by ${signer} is saved after filling in and after rotating, and its signature no longer counts as valid`, async ({
    page,
  }, testInfo) => {
    const errors = await open(page, testInfo);
    const notice = page.getByTestId("signature-notice");
    await expect(notice).toContainText("Signatur gültig");
    const fields = await signatureFields(await stored(page));

    await fillName(page, "Clara");
    await save(page);
    expect(await nameIn(await stored(page))).toBe("Clara");
    expect(await checkSignatures(await stored(page))).toMatchObject([extended]);
    await expect(notice).toContainText(EXTENDED);
    await expect(notice).not.toContainText("Signatur gültig");

    await page.reload();
    await expectEditorReady(page, errors);
    await expect(notice).toContainText(EXTENDED);
    await expect(notice).not.toContainText("Signatur gültig");
    await rotate(page);
    await save(page);
    const saved = await stored(page);
    expect(await rotationOf(saved)).toBe(90);
    expect(await nameIn(saved)).toBe("Clara");
    expect(await signatureFields(saved)).toEqual(fields);
    expect(await checkSignatures(saved)).toMatchObject([extended]);
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("empty signature fields of other programs and several signatures stay as they are in the file", async ({
  page,
}, testInfo) => {
  const original = await signed(await withEmptyFields(), "Erste", "Zweite");
  const fields = await signatureFields(original);
  expect(fields).toHaveLength(5);
  await openPdf(page, testInfo, original);
  await fillName(page, "Clara");
  const downloaded = await downloadPdf(page);
  await save(page);
  for (const pdf of [downloaded, await stored(page)]) {
    expect(await nameIn(pdf)).toBe("Clara");
    expect(await signatureFields(pdf)).toEqual(fields);
    expect(await checkSignatures(pdf)).toMatchObject([extended, extended]);
  }
});

test("a PDF with empty signature fields and something behind its end can still be signed", async ({
  page,
}, testInfo) => {
  // signPdf nimmt nur ein sauberes Ende (ISO 32000-1 7.5.5); das hängt x2t beim Speichern an.
  const pdf = await withEmptyFields();
  await openPdf(page, testInfo, new Uint8Array(Buffer.concat([pdf, Buffer.from("\n% Rest\n")])));
  await signDigitally(page, "Anna Berger");
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig");
  expect(await checkSignatures(await stored(page))).toMatchObject([{ intact: true, coversWholeFile: true }]);
});

test("a redaction in a signed PDF writes the file anew, and its signature is invalid", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  const tools = page.getByRole("toolbar", { name: "PDF-Werkzeuge" });
  await tools.getByRole("button", { name: "Schwärzen", exact: true }).click();
  const from = await pagePoint(page, 70, 780);
  const to = await pagePoint(page, 250, 750);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await tools.getByRole("button", { name: "Schwärzungen anwenden" }).click();
  await save(page);
  const saved = await stored(page);
  expect(await signatureFields(saved)).toHaveLength(1);
  expect(await checkSignatures(saved)).toMatchObject([{ intact: false }]);
});

test("two people change a signed PDF, and it is saved on its own", async ({ page, browser }, testInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await fillName(page, "Clara");
  await ben.page.bringToFront();
  await rotate(ben.page);
  await expect
    .poll(async () => [await nameIn(await stored(page)), await rotationOf(await stored(page))], {
      timeout: 60_000,
    })
    .toEqual(["Clara", 90]);
  expect(await checkSignatures(await stored(page))).toMatchObject([extended]);
});

test("a changed signed PDF goes out as PDF-A, as a new PDF and into a signature request", async ({
  page,
}, testInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  await fillName(page, "Clara");

  const { file } = await downloadWithName(page, () => chooseMenu(page, "Datei", "Als PDF/A herunterladen"));
  const archived = new Uint8Array(await readFile(await file.path()));
  expect((await PDFDocument.load(archived)).getPageCount()).toBe(2);
  expect(await checkSignatures(archived)).toEqual([]);

  await chooseMenu(page, "Seiten", "Als neues PDF speichern");
  await expect(page.getByTestId("editor-notice")).toContainText("vertrag – Seite 1.pdf");

  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  const link = await dialog.locator("[data-sign-link]").inputValue();
  const frozen = await page.request.get(`/api${new URL(link).pathname}/content`);
  const requested = new Uint8Array(await frozen.body());
  expect(await nameIn(requested)).toBe("Clara");
  expect(await checkSignatures(requested)).toMatchObject([extended]);
  await dialog.getByRole("button", { name: "Schließen" }).click();

  await page.getByRole("button", { name: "Zurück" }).click();
  await page.getByRole("link", { name: "vertrag – Seite 1.pdf", exact: true }).click();
  await expect(page).toHaveURL(/\/edit\//);
  const extracted = await stored(page);
  expect(await nameIn(extracted)).toBe("Clara");
  // Ein neu geschriebenes PDF: Das Feld ist noch da, seine Signatur passt nicht mehr.
  expect(await checkSignatures(extracted)).toMatchObject([{ intact: false }]);
});

test("another signed PDF is appended to a signed one, and both are saved", async ({ page }, testInfo) => {
  await openPdf(page, testInfo, await signed(await withEmptyFields(), "Auftrag"));
  const appended = testInfo.outputPath("anhang.pdf");
  await writeFile(appended, await signed(await withEmptyFields(), "Anhang"));
  await page.getByTestId("append-pdf-input").setInputFiles(appended);
  await expect(page.getByTestId("pdf-position")).toHaveText(/von 4$/);
  await save(page);
  const saved = await stored(page);
  // Je vier Felder; die Signatur im Anhang gehört zu einer anderen Datei und passt nicht mehr.
  expect(await signatureFields(saved)).toHaveLength(8);
  expect(await checkSignatures(saved)).toMatchObject([extended, { intact: false }]);
});

test("a signed PDF without changes, or with all of them undone, is downloaded and saved as it is, with its signature valid", async ({
  page,
}, testInfo) => {
  const original = await signed(formular, "Auftrag");
  await openPdf(page, testInfo, original);
  expect(await downloadPdf(page)).toEqual(original);
  await rotate(page);
  await expect(page.getByTestId("signature-notice")).toContainText(
    "Beim Speichern wird die Signatur ungültig.",
  );
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expect(page.getByTestId("signature-notice")).not.toContainText("Beim Speichern");
  await save(page);
  expect(await stored(page)).toEqual(original);
  expect(await checkSignatures(await stored(page))).toMatchObject([{ intact: true, coversWholeFile: true }]);
});

test("after saving a change, the open PDF no longer shows its signature as valid, until the change is undone and saved", async ({
  page,
}, testInfo) => {
  const original = await signed(formular, "Auftrag");
  await openPdf(page, testInfo, original);
  const notice = page.getByTestId("signature-notice");
  await expect(notice).toContainText("Signatur gültig");
  await rotate(page);
  await expect(notice).toContainText("Beim Speichern wird die Signatur ungültig.");
  await save(page);
  await expect(notice).not.toContainText("Beim Speichern");
  await expect(notice).toContainText(EXTENDED);
  await expect(notice).not.toContainText("Signatur gültig");

  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await save(page);
  expect(await stored(page)).toEqual(original);
  await expect(notice).toContainText("Signatur gültig");

  // Gespeichert ist wieder die geöffnete Fassung: Sie lässt sich signieren.
  await signDigitally(page, "Bernd Krause");
  await expect(notice).toContainText("Digital signiert von Bernd Krause", { timeout: 60_000 });
  expect(await checkSignatures(await stored(page))).toMatchObject([
    extended,
    { intact: true, coversWholeFile: true },
  ]);
});

test("a save that arrived without its answer no longer shows the signature as valid", async ({
  page,
}, testInfo) => {
  let isLost = false;
  await page.route("**/content", async (route) => {
    if (isLost || route.request().method() !== "PUT") return route.continue();
    isLost = true;
    await route.fetch();
    await route.abort();
  });
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  const notice = page.getByTestId("signature-notice");
  await expect(notice).toContainText("Signatur gültig");
  await rotate(page);
  await expect(notice).toContainText("Beim Speichern wird die Signatur ungültig.");
  await page.keyboard.press("Control+s");
  await expect.poll(async () => rotationOf(await stored(page))).toBe(90);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
  await expect(notice).toContainText(EXTENDED);
  await expect(notice).not.toContainText("Signatur gültig");
});

test("a change by someone else shows at once that the signature does not cover it, for everyone", async ({
  page,
  browser,
}, testInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig");
  const ben = await openAs(browser, page.url(), testInfo);
  await rotate(ben.page);
  const expectExtended = async (open: Page) => {
    const notice = open.getByTestId("signature-notice");
    await expect(notice).toContainText(EXTENDED);
    await expect(notice).not.toContainText("Signatur gültig");
  };
  await expectExtended(page);
  await expectExtended(ben.page);
  // Wer erst jetzt dazukommt, öffnet dieselben Bytes und bekommt die Änderung aus dem Protokoll.
  await ben.page.reload();
  await expectExtended(ben.page);
});

test("a signed PDF that someone else has changed is signed with their change, once everyone has closed it", async ({
  page,
  browser,
}, testInfo) => {
  const errors = await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig");
  const ben = await openAs(browser, page.url(), testInfo);
  await rotate(ben.page);
  await expect.poll(async () => rotationOf(await stored(page)), { timeout: 60_000 }).toBe(90);
  await page.bringToFront();
  const dialog = await signDigitally(page, "Bernd Krause");
  await expect(dialog.getByRole("alert")).toContainText("Das signierte PDF wurde geändert");
  expect(await rotationOf(await stored(page))).toBe(90);

  // Was die Meldung rät: Erst wenn alle es geschlossen haben, öffnet es mit der Änderung in den Bytes.
  const url = page.url();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  for (const { page: open } of [ben, { page }]) {
    await open.getByRole("button", { name: "Zurück" }).click();
    await expect(open).not.toHaveURL(/\/edit\//);
  }
  await page.goto(url);
  await expectEditorReady(page, errors);
  await signDigitally(page, "Bernd Krause");
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig", { timeout: 60_000 });
  const saved = await stored(page);
  expect(await rotationOf(saved)).toBe(90);
  expect(await checkSignatures(saved)).toMatchObject([extended, { intact: true, coversWholeFile: true }]);
});

/** Annas signiertes PDF, das Ben auch offen hat; `benRotates` dreht bei ihm die Seite und wartet, bis es gespeichert ist. */
const openSignedTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig");
  const ben = await openAs(browser, page.url(), testInfo);
  const rotation = async () => rotationOf(await stored(ben.page));
  const benRotates = async () => {
    await rotate(ben.page);
    await expect.poll(rotation, { timeout: 60_000 }).toBe(90);
  };
  return { benRotates, rotation };
};

/** Wartet auf das Speichern der signierten Fassung: Nur das geht ohne Sitzung zum Server. */
const signedUpload = (page: Page) =>
  page.waitForResponse(
    (reply) => reply.request().method() === "PUT" && !reply.request().headers()["x-schreibzeug-session-save"],
  );

for (const { when, isBack } of [
  { when: "while the connection is gone", isBack: false },
  { when: "once editing has ended after a lost connection", isBack: true },
])
  test(`a signed PDF is not signed without what someone else saved meanwhile, ${when}`, async ({
    page,
    browser,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    const { benRotates, rotation } = await openSignedTogether(page, browser, testInfo);
    await connection.cut();
    await benRotates();
    if (isBack) {
      connection.allow();
      await expect(page.getByTestId("save-notice")).toContainText("Bearbeiten beendet", { timeout: 40_000 });
    }
    await page.bringToFront();
    const uploaded = signedUpload(page);
    const dialog = await signDigitally(page, "Bernd Krause");
    await uploaded;
    expect(await rotation()).toBe(90);
    await expect(dialog.getByRole("alert")).toContainText("Das signierte PDF wurde geändert");
  });

test("what someone else saves while the signed PDF is being uploaded stays in the newest version", async ({
  page,
  browser,
}, testInfo) => {
  const { benRotates, rotation } = await openSignedTogether(page, browser, testInfo);
  await page.bringToFront();
  await page.route("**/content", async (route) => {
    const request = route.request();
    if (request.method() === "PUT" && !request.headers()["x-schreibzeug-session-save"]) await benRotates();
    await route.continue();
  });
  const uploaded = signedUpload(page);
  const dialog = await signDigitally(page, "Bernd Krause");
  await uploaded;
  expect(await rotation()).toBe(90);
  await expect(dialog.getByRole("alert")).toContainText("Das signierte PDF wurde geändert");
});

test("someone only viewing sees no valid signature while the stored version still holds a change that was undone", async ({
  page,
  browser,
}, testInfo) => {
  await openPdf(page, testInfo, await signed(formular, "Auftrag"));
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const viewer = await (await browser.newContext()).newPage();
  await signUp(viewer, { ...own, name: "Ben Krämer", email });
  const id = openFileId(page);
  const shared = await page.request.put(`/api/nodes/${id}/shares`, { data: { email, role: "view" } });
  expect(shared.ok(), await shared.text()).toBe(true);
  await viewer.goto(page.url());
  await expectEditorReady(viewer, collectErrors(viewer));
  const notice = viewer.getByTestId("signature-notice");
  await expect(notice).toContainText("Signatur gültig");

  await page.bringToFront();
  await rotate(page);
  await save(page);
  // Das Zurücknehmen kommt an, gespeichert wird es nicht mehr.
  await page.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  const refused = page.waitForEvent("requestfailed", (request) => request.method() === "PUT");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await refused;
  await page.close();
  expect(await checkSignatures(await storedDocx(viewer, id))).toMatchObject([extended]);
  await expect(notice).toContainText(EXTENDED);
  await expect(notice).not.toContainText("Signatur gültig");
});

test("a signed PDF whose change was undone and saved only after the connection ended for good is valid again", async ({
  page,
}, testInfo) => {
  const closers: (() => Promise<void>)[] = [];
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    socket.connectToServer();
    closers.push(() => socket.close({ code: 4403 }));
  });
  const original = await signed(formular, "Auftrag");
  await openPdf(page, testInfo, original);
  await rotate(page);
  await save(page);
  await page.route("**/content", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  const refused = page.waitForEvent("requestfailed", (request) => request.method() === "PUT");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await refused;
  await page.unroute("**/content");
  await closers.at(-1)?.();
  await expect(page.getByTestId("save-notice")).toContainText("Bearbeiten beendet", { timeout: 40_000 });
  await expect.poll(async () => Buffer.compare(await stored(page), original)).toBe(0);
  await expect(page.getByTestId("signature-notice")).toContainText("Signatur gültig");
});
