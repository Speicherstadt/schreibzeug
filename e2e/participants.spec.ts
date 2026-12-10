import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder, share, signUpBen, upload } from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const formularPdf = join(import.meta.dirname, "../test-files/formular.pdf");

/** The button in the editor's head that says who else is in the file. */
const whoIsIn = (page: Page) => page.getByRole("button", { name: /^In der Datei:/ });

/** Opens the list behind the button, if it is not open, as a screen reader would find it. */
const openList = async (page: Page) => {
  const button = whoIsIn(page);
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  return page.getByRole("list", { name: "In der Datei" });
};

/**
 * Anna's test folder with one file, shared with Ben, and the file open for both: Anna in the
 * test's page, Ben in a browser of his own, by the file's address.
 */
const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  role: "Darf bearbeiten" | "Darf ansehen",
  addFile: (page: Page) => Promise<void>,
) => {
  const errors = collectErrors(page);
  const folder = await openOwnFolder(page, testInfo);
  const ben = await signUpBen(browser, testInfo);
  await addFile(page);
  await expectEditorReady(page, errors);
  const url = page.url();
  // Shared from the folder list, in a tab of its own, while the file stays open.
  const files = await page.context().newPage();
  await files.goto("/");
  await share(files, folder, ben.email, role);
  await files.close();
  const benErrors = collectErrors(ben.page);
  await ben.page.goto(url);
  await expectEditorReady(ben.page, benErrors);
  return { url, ben: ben.page };
};

const uploadAndOpen = (path: string, name: string) => async (page: Page) => {
  await upload(page, path, name);
  await page.getByRole("link", { name, exact: true }).click();
};

/**
 * How many connections the text engine has in its participant list (common/docscoapi.js
 * `_countUsers`; word/api.js keeps the API on `window.editor`). Only a test looks there.
 */
const engineConnections = async (page: Page): Promise<number> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as { editor?: { CoAuthoringApi: { _CoAuthoringApi: { _countUsers: number } } } }
    ).editor;
    return engine?.CoAuthoringApi._CoAuthoringApi._countUsers ?? 0;
  });
};

test("each sees the other in the head, once for two tabs, and nobody once they have left", async ({
  page,
  browser,
}, testInfo) => {
  const { url, ben } = await openTogether(
    page,
    browser,
    testInfo,
    "Darf bearbeiten",
    uploadAndOpen(helloDocx, "hello.docx"),
  );

  await expect(whoIsIn(page)).toHaveAccessibleName("In der Datei: Ben Krämer", { timeout: 30_000 });
  await expect(whoIsIn(ben)).toHaveAccessibleName("In der Datei: Anna Berger");
  // The circle shows the initials, the name is in the tooltip and in the list.
  await expect(whoIsIn(page)).toContainText("BK");
  await expect(whoIsIn(page).getByTitle("Ben Krämer")).toBeVisible();
  await expect(await openList(page)).toMatchAriaSnapshot(`
    - list "In der Datei":
      - listitem: Ben Krämer
  `);

  // Ben in a second tab: three connections in Anna's engine, still one person in her head.
  const benAgain = await ben.context().newPage();
  const errors = collectErrors(benAgain);
  await benAgain.goto(url);
  await expectEditorReady(benAgain, errors);
  await expect.poll(() => engineConnections(page), { timeout: 30_000 }).toBe(3);
  await expect((await openList(page)).getByRole("listitem")).toHaveCount(1);
  await expect(whoIsIn(page)).toHaveAccessibleName("In der Datei: Ben Krämer");

  await ben.context().close();
  await expect(whoIsIn(page)).toBeHidden({ timeout: 30_000 });
});

test("someone who may only look appears as a viewer", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(
    page,
    browser,
    testInfo,
    "Darf ansehen",
    uploadAndOpen(helloDocx, "hello.docx"),
  );

  await expect(whoIsIn(page)).toHaveAccessibleName("In der Datei: Ben Krämer (nur ansehen)", {
    timeout: 30_000,
  });
  await expect(await openList(page)).toMatchAriaSnapshot(`
    - list "In der Datei":
      - listitem: Ben Krämer nur ansehen
  `);
  // The viewer sees who is editing, too.
  await expect(whoIsIn(ben)).toHaveAccessibleName("In der Datei: Anna Berger");
});

for (const kind of ["Tabelle", "Präsentation"] as const) {
  test(`each sees the other in the head of a new ${kind}`, async ({ page, browser }, testInfo) => {
    const { ben } = await openTogether(page, browser, testInfo, "Darf bearbeiten", (page) =>
      createFile(page, kind, "Zusammen"),
    );
    await expect(whoIsIn(page)).toHaveAccessibleName("In der Datei: Ben Krämer", { timeout: 30_000 });
    await expect(whoIsIn(ben)).toHaveAccessibleName("In der Datei: Anna Berger");
  });
}

test("each sees the other in the head of a PDF", async ({ page, browser }, testInfo) => {
  const { ben } = await openTogether(
    page,
    browser,
    testInfo,
    "Darf bearbeiten",
    uploadAndOpen(formularPdf, "formular.pdf"),
  );
  await expect(whoIsIn(page)).toHaveAccessibleName("In der Datei: Ben Krämer", { timeout: 30_000 });
  await expect(whoIsIn(ben)).toHaveAccessibleName("In der Datei: Anna Berger");
});
