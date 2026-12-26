import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  documentText,
  downloadWithName,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  signUp,
  upload,
} from "./app";
import { partXml } from "./docx";
import { expectFailed, failEngine } from "./engine-failure";
import { clickBack, leaveDialog, typeWord } from "./leave";
import { openField, typeIntoField } from "./pdf-page";
import { formulaBar, goTo } from "./sheet";
import { test } from "./test";

/** Was Ben sieht, wenn Anna seine Rechte an einer Datei ändert, die er gerade offen hat (#420). */

/** Anna hat die Datei offen, Ben darf sie bearbeiten; `/edit/${fileId}` öffnet sie auch bei ihm. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo, name: string) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files", name), name);
  await openDocument(page, name, collectErrors(page));
  const fileId = openFileId(page);
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signUp(ben, { name: "Ben Krämer", email, password: own.password });
  const share = async (role: "edit" | "view") => {
    const answer = await page.request.put(`/api/nodes/${fileId}/shares`, { data: { email, role } });
    expect(answer.ok(), await answer.text()).toBe(true);
    return (await answer.json()) as { userId: string }[];
  };
  const [bensShare] = await share("edit");
  const mayOnlyView = () => share("view");
  const mayNothing = async () => {
    const answer = await page.request.delete(`/api/nodes/${fileId}/shares/${bensShare?.userId}`);
    expect(answer.ok(), await answer.text()).toBe(true);
  };
  return { ben, fileId, mayOnlyView, mayNothing };
};

/** Wie viel Platz unter der Ansicht der Engine leer bleibt (word/api.js `id_main`). */
const heightBelowDocument = async (page: Page): Promise<number> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const view = document.getElementById("id_main_view")?.getBoundingClientRect();
    return window.innerHeight - (view?.bottom ?? 0);
  });
};

const statusOf = (page: Page) => page.getByTestId("editor-status");
const hint = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

/** Nichts zum Bearbeiten mehr: weder Menüs noch Werkzeugleiste noch „Speichern“. */
const expectNoEditing = async (page: Page) => {
  await expect(page.getByRole("menubar").getByRole("menuitem")).toHaveText(["Datei", "Hilfe"]);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fett" })).toHaveCount(0);
};

const expectOnlyViewing = async (page: Page) => {
  await expect(statusOf(page)).toHaveText("Nur ansehen");
  await expectNoEditing(page);
};

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"])
  test(`${name} opens again to look at when one may only look any more`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, fileId, mayOnlyView } = await openTogether(page, browser, testInfo, name);
    await ben.goto(`/edit/${fileId}`);
    await expectEditorReady(ben, collectErrors(ben));
    await mayOnlyView();
    await expect(hint(ben, "Du darfst diese Datei nur noch ansehen.")).toBeVisible();
    await expectOnlyViewing(ben);
    await expect(statusOf(page)).toHaveText("Gespeichert");
  });

test("what was typed before is still there after one may only look", async ({ page, browser }, testInfo) => {
  const { ben, fileId, mayOnlyView } = await openTogether(page, browser, testInfo, "hello.docx");
  await ben.goto(`/edit/${fileId}`);
  await expectEditorReady(ben, collectErrors(ben));
  await ben.getByTestId("engine-frame").click({ position: { x: 500, y: 200 } });
  await ben.keyboard.type("Bens Satz.");
  await expect.poll(() => documentText(page)).toContain("Bens Satz.");
  await mayOnlyView();
  await expectOnlyViewing(ben);
  await expect.poll(() => documentText(ben)).toContain("Bens Satz.");
});

/** Bens Leitung: `cut` trennt ihn vom Relay und von der Datei, bis `restore` sie wieder freigibt. */
const lineOf = async (ben: Page, fileId: string) => {
  const line = { isDown: false, cut: () => {} };
  await ben.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (line.isDown) return void socket.close();
    socket.connectToServer();
    line.cut = () => void socket.close();
  });
  await ben.route(`**/api/nodes/${fileId}`, (route) => (line.isDown ? route.abort() : route.continue()));
  return {
    cut: async () => {
      line.isDown = true;
      line.cut();
      await expect(statusOf(ben)).toHaveText("Verbindet neu …");
    },
    restore: () => {
      line.isDown = false;
    },
  };
};

/** Länger, als der Kanal früher durchhielt (#448); er versucht es rund 90 Sekunden. */
const LONG_BREAK_MS = 15_000;

test("a right taken away while the network was gone shows once it is back", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId, mayOnlyView } = await openTogether(page, browser, testInfo, "hello.docx");
  const line = await lineOf(ben, fileId);
  await ben.goto(`/edit/${fileId}`);
  await expectEditorReady(ben, collectErrors(ben));
  await line.cut();
  await mayOnlyView();
  await ben.waitForTimeout(LONG_BREAK_MS);
  line.restore();
  await expectOnlyViewing(ben);
});

test("who may not open the file any more reads that, and keeps the document on the screen", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId, mayNothing } = await openTogether(page, browser, testInfo, "hello.docx");
  await ben.goto(`/edit/${fileId}`);
  await expectEditorReady(ben, collectErrors(ben));
  await mayNothing();
  await expect(hint(ben, "Diese Datei gibt es nicht mehr, oder du hast keinen Zugriff mehr.")).toBeVisible();
  await expect(statusOf(ben)).toHaveText("Kein Zugriff");
  await expectNoEditing(ben);
  await ben.getByTestId("engine-frame").click({ button: "right", position: { x: 500, y: 200 } });
  await expect(ben.getByRole("menuitem", { name: "Einfügen", exact: true })).toHaveCount(0);
  expect(await documentText(ben)).toContain("Hallo Schreibzeug");
  // Die Engine füllt auch den Platz, den die Werkzeugleiste frei macht.
  await expect.poll(() => heightBelowDocument(ben)).toBeLessThan(5);
});

test("a failed editor keeps its copy to download when one may only look any more", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId, mayOnlyView } = await openTogether(page, browser, testInfo, "hello.docx");
  await ben.goto(`/edit/${fileId}`);
  await expectEditorReady(ben, collectErrors(ben));
  await failEngine(ben);
  await expectFailed(ben);
  const asked = ben.waitForResponse((response) => response.url().endsWith(`/api/nodes/${fileId}`));
  await mayOnlyView();
  await asked;
  await ben.waitForTimeout(1_000);
  await expectFailed(ben);
  await ben.getByRole("button", { name: "Neu laden" }).click();
  await expectOnlyViewing(ben);
});

/** Ben hat getippt, und sein Text kommt in keine Version: Der Server nimmt von ihm keine an. */
const typeUnsaved = async (ben: Page, fileId: string) => {
  await ben.route("**/content*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { kind: "storage", message: "Kein Platz mehr." } })
      : route.fallback(),
  );
  await ben.goto(`/edit/${fileId}`);
  await expectEditorReady(ben, collectErrors(ben));
  await ben.bringToFront();
  await typeWord(ben, "Bens Satz.");
  await expect(statusOf(ben)).toHaveAttribute("data-modified", "true");
};
const answerLeaving = (page: Page, name: "Bleiben" | "Ohne Speichern verlassen") =>
  leaveDialog(page).getByRole("button", { name }).click();

test("who leaves with unsaved text after access ended is asked first, then gets out", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId, mayNothing } = await openTogether(page, browser, testInfo, "hello.docx");
  await typeUnsaved(ben, fileId);
  await mayNothing();
  await expect(statusOf(ben)).toHaveText("Kein Zugriff");
  await clickBack(ben);
  await answerLeaving(ben, "Bleiben");
  expect(await documentText(ben)).toContain("Bens Satz.");
  await clickBack(ben);
  await answerLeaving(ben, "Ohne Speichern verlassen");
  await expect(ben).toHaveURL(/\/shared$/);
});

test("the question on leaving stays when one may only look any more, and staying opens the file to look at", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, fileId, mayOnlyView } = await openTogether(page, browser, testInfo, "hello.docx");
  await typeUnsaved(ben, fileId);
  await clickBack(ben);
  await expect(leaveDialog(ben)).toBeVisible();
  await mayOnlyView();
  // Nicht der Rat zur Kopie: Mit „Bleiben“ öffnet die Datei neu, bevor jemand eine laden kann.
  await expect(leaveDialog(ben).getByRole("alert")).toHaveText(
    "Du darfst diese Datei nur noch ansehen. Was du zuletzt getippt hast, kann fehlen.",
  );
  await answerLeaving(ben, "Bleiben");
  await expect(hint(ben, "Du darfst diese Datei nur noch ansehen.")).toBeVisible();
  await expectOnlyViewing(ben);
  await expect(leaveDialog(ben)).toHaveCount(0);
  await expect.poll(() => documentText(ben)).toContain("Bens Satz.");
  await clickBack(ben);
  await expect(ben).toHaveURL(/\/shared$/);
});

test("signing out elsewhere leaves the open document where it is", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", collectErrors(page));
  const url = page.url();
  const asked = page.waitForResponse((response) => response.status() === 401);
  const { origin } = new URL(url);
  const out = await page.request.post("/api/auth/sign-out", { data: {}, headers: { origin } });
  expect(out.ok(), await out.text()).toBe(true);
  await asked;
  await page.waitForTimeout(1_000);
  expect(page.url()).toBe(url);
  expect(await documentText(page)).toContain("Hallo Schreibzeug");
});

const copyOf = async (page: Page): Promise<Uint8Array> => {
  const { file } = await downloadWithName(page, () =>
    page.getByRole("button", { name: "Herunterladen", exact: true }).first().click(),
  );
  return new Uint8Array(await readFile(await file.path()));
};

/** Was noch offen war, als der Zugriff endete: Es steht zu lesen da, also gehört es in die Kopie, zu der die Zeile rät. */
const OPEN_INPUTS = {
  "an open cell": {
    name: "preise.xlsx",
    type: async (page: Page) => {
      await goTo(page, "A1");
      await page.keyboard.type("Halb fertig");
      await expect(formulaBar(page)).toHaveValue("Halb fertig");
    },
    read: async (copy: Uint8Array) => partXml(copy, "xl/sharedStrings.xml"),
  },
  "an open PDF field": {
    name: "formular.pdf",
    type: async (page: Page) => {
      await openField(page, { name: "name", at: [240, 716] });
      await typeIntoField(page, "name", "Halb fertig");
    },
    read: async (copy: Uint8Array) =>
      (await PDFDocument.load(copy)).getForm().getTextField("name").getText() ?? "",
  },
};

for (const [what, { name, type, read }] of Object.entries(OPEN_INPUTS))
  for (const when of ["when access ends", "when access ended during a long break in the connection"])
    test(`what stands in ${what} ${when} is in the copy the notice advises`, async ({
      page,
      browser,
    }, testInfo) => {
      const { ben, fileId, mayNothing } = await openTogether(page, browser, testInfo, name);
      const line = await lineOf(ben, fileId);
      await ben.goto(`/edit/${fileId}`);
      await expectEditorReady(ben, collectErrors(ben));
      await ben.bringToFront();
      await type(ben);
      const isBroken = when !== "when access ends";
      if (isBroken) await line.cut();
      await mayNothing();
      if (isBroken) await ben.waitForTimeout(LONG_BREAK_MS);
      line.restore();
      await expect(statusOf(ben)).toHaveText("Kein Zugriff");
      await expect(hint(ben, "Nicht alles ist gespeichert")).toBeVisible();
      expect(await read(await copyOf(ben))).toContain("Halb fertig");
    });
