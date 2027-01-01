import { expect, type Page, test } from "@playwright/test";
import {
  collectErrors,
  createFolder,
  credentialsFor,
  expectEditorReady,
  goOffline,
  goOnline,
  openDocument,
  row,
  rowAction,
  signUp,
  upload,
} from "./app";
import { accountRow, makeAdmin } from "./managed-accounts";
import { openRequests } from "./signing";

/** Ohne Netz wartet eine Abfrage, statt zu scheitern (main.tsx, `networkMode`): Der Grund muss trotzdem dastehen. */
const UNREACHABLE = "Der Server ist nicht erreichbar.";

type Case = {
  what: string;
  open: (page: Page) => Promise<void>;
  says: string[];
  /** Blieb bisher stehen, als käme gleich etwas. */
  waits?: string;
  /** Was mit dem Netz von selbst erscheint. */
  back: (page: Page) => ReturnType<Page["locator"]>;
};

const area = (name: string) => (page: Page) => page.getByRole("link", { name, exact: true }).click();

const CASES: Case[] = [
  {
    what: "a folder",
    open: (page) => page.getByRole("link", { name: "Ablage" }).click(),
    says: [UNREACHABLE],
    waits: "Lädt …",
    back: (page) => page.locator("section, dialog").getByText("Dieser Ordner ist leer"),
  },
  {
    what: "“Zuletzt”",
    open: area("Zuletzt"),
    says: [UNREACHABLE],
    waits: "Lädt …",
    back: (page) => row(page, "hello.docx"),
  },
  {
    what: "“Für mich freigegeben”",
    open: area("Für mich freigegeben"),
    says: [UNREACHABLE],
    waits: "Lädt …",
    back: (page) => page.locator("section, dialog").getByText("Noch hat niemand"),
  },
  {
    what: "the trash",
    open: area("Papierkorb"),
    says: [UNREACHABLE],
    waits: "Lädt …",
    back: (page) => page.locator("section, dialog").getByText("Der Papierkorb ist leer"),
  },
  {
    what: "the search",
    open: (page) => page.getByRole("searchbox").fill("hello"),
    says: [UNREACHABLE],
    waits: "Sucht …",
    back: (page) => row(page, "hello.docx"),
  },
  {
    what: "“Versionen”",
    open: (page) => rowAction(page, "hello.docx", "Versionen"),
    says: [UNREACHABLE],
    waits: "Lädt …",
    back: (page) => page.getByRole("list", { name: "Versionen" }),
  },
  {
    what: "“Teilen”",
    open: (page) => page.getByRole("button", { name: "hello.docx teilen", exact: true }).click(),
    says: [`Freigaben nicht geladen: ${UNREACHABLE}`, `Links nicht geladen: ${UNREACHABLE}`],
    back: (page) => page.locator("section, dialog").getByText("Noch mit niemandem geteilt"),
  },
];

for (const { what, open, says, waits, back } of CASES)
  test(`without a network ${what} says why nothing is there`, async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await createFolder(page, "Ablage");
    await upload(page, "test-files/hello.docx", "hello.docx");
    await goOffline(page);
    await open(page);
    await expect(page.getByRole("alert")).toHaveText(says, { timeout: 5_000 });
    if (waits) await expect(page.getByText(waits, { exact: true })).toHaveCount(0);
    await goOnline(page);
    await expect(back(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

test("without a network the question before deleting an account says why it cannot count the files", async ({
  page,
}, testInfo) => {
  const credentials = credentialsFor(testInfo);
  await signUp(page, credentials);
  makeAdmin(credentials.email);
  await page.goto("/settings");
  const own = accountRow(page, credentials.email);
  await expect(own).toBeVisible();
  await goOffline(page);
  await own.getByRole("button", { name: /Aktionen/ }).click();
  await page.getByRole("menuitem", { name: "Konto löschen …" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 5_000 });
  await expect(dialog).not.toContainText("werden gezählt");
  await goOnline(page);
  await expect(dialog).toContainText("Dateien: 0");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("without a network the search does not show the hits of the term before", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, "test-files/hello.docx", "hello.docx");
  const field = page.getByRole("searchbox");
  await field.fill("hello");
  await expect(page.getByTestId("search-results").locator('tr[data-node="hello.docx"]')).toBeVisible();
  await goOffline(page);
  await field.fill("rechnung");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 5_000 });
  await expect(row(page, "hello.docx")).toHaveCount(0);
  await goOnline(page);
  await expect(page.getByTestId("search-status")).toHaveText("Nichts gefunden.");
});

test("the reason why a search failed goes with its term, the next one says that it searches", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.route(/\/api\/search/, async (route) => {
    if (route.request().url().includes("rechnung")) return route.fulfill({ status: 404, json: {} });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    return route.continue();
  });
  const field = page.getByRole("searchbox");
  await field.fill("rechnung");
  await expect(page.getByRole("alert")).toBeVisible();
  await field.fill("hello");
  await expect(page.getByTestId("search-status")).toHaveText("Sucht …", { timeout: 1_200 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(row(page, "hello.docx")).toBeVisible();
});

test("without a network the choice of recipients says why no table is there", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  // Neu geladen kennt der Editor den Ordner nicht mehr.
  await page.reload();
  await expectEditorReady(page, errors);
  await goOffline(page);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Serienbrief", exact: true }).click();
  await page.getByRole("menuitem", { name: "Empfänger wählen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Empfänger wählen" });
  await expect(dialog.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 5_000 });
  await expect(dialog).not.toContainText("Lädt …");
  await goOnline(page);
  await expect(dialog).toContainText("Keine Tabellen in diesem Ordner");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("without a network “Unterschriften anfordern” says why the requests are missing", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, "test-files/formular.pdf", "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await goOffline(page);
  const dialog = await openRequests(page);
  await expect(dialog.getByRole("alert")).toHaveText(`Vorgänge nicht geladen: ${UNREACHABLE}`, {
    timeout: 5_000,
  });
  await expect(dialog).not.toContainText("Lädt …");
  // Was der Klick nicht schafft, steht für sich da.
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await openRequests(page);
  await goOnline(page);
  await expect(dialog).toContainText("noch keine Unterschriften angefordert");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});
