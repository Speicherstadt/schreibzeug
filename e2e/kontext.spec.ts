import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { hold } from "./app";
import { E2E_EMBEDDED_URL, E2E_KONTEXT_URL, kontextNameOf } from "./kontext";
import { lettersTo } from "./mail";

/**
 * Schreibzeug with Kontext (docs/internals/kontext-internals.md): signing in through Kontext, and the module
 * "Dokumente", where Kontext shows Schreibzeug in a frame (here its stand-in, fake-kontext.ts).
 */

/** Signs in at "Kontext" (its own sign-in form), as each test's person of its own. */
const signInAtKontext = async (page: Page, email: string) => {
  await page.goto(`${E2E_KONTEXT_URL}/login?return=/health`);
  await page.getByLabel("E-Mail bei Kontext").fill(email);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
};

const emailFor = (title: string) => `${title.replace(/\W+/g, "-").toLowerCase()}-${Date.now()}@weber.test`;

/** The messages Kontext's page got from the frame. */
const received = (page: Page) =>
  page.evaluate(() => (window as unknown as { received: { type: string }[] }).received);

const tell = (page: Page, message: Record<string, unknown>) =>
  page.evaluate((data) => (window as unknown as { tell: (m: unknown) => void }).tell(data), message);

test("signs in with Kontext instead of a password", async ({ page }, testInfo) => {
  await page.goto(`${E2E_EMBEDDED_URL}/login`);
  await page.getByRole("button", { name: "Anmelden mit Kontext" }).click();
  // No session at Kontext yet: its sign-in, then back.
  const email = emailFor(testInfo.title);
  await page.getByLabel("E-Mail bei Kontext").fill(email);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  await expect(page.getByTestId("user-name")).toHaveText(kontextNameOf(email));
  // No password of its own: the settings say where it is changed instead of asking for one.
  await page.goto(`${E2E_EMBEDDED_URL}/settings`);
  const password = page.getByRole("region", { name: "Passwort" });
  await expect(password).toContainText("Du meldest dich über Kontext an");
  await expect(password.getByLabel("Aktuelles Passwort")).toHaveCount(0);
});

test("connects an account with a password to Kontext after signing in with the password", async ({
  page,
  request,
}, testInfo) => {
  const email = emailFor(testInfo.title);
  const password = "kaffee-werkbank-dokumente";
  // The account was made with a password before Kontext came (its own request, not this browser's).
  const made = await request.post(`${E2E_EMBEDDED_URL}/api/auth/sign-up/email`, {
    headers: { origin: E2E_EMBEDDED_URL },
    data: { name: "Mit Passwort", email, password },
  });
  expect(made.ok()).toBe(true);
  await signInAtKontext(page, email);
  await page.goto(`${E2E_EMBEDDED_URL}/login`);
  await page.getByRole("button", { name: "Anmelden mit Kontext" }).click();
  // Kontext may not vouch for an address someone registered with a password: the password first.
  await expect(page.getByRole("main").getByRole("status")).toContainText("schon ein Konto mit Passwort");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  // From now on Kontext signs the account in.
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.getByRole("button", { name: "Anmelden mit Kontext" }).click();
  await expect(page.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
});

test("shows itself in Kontext's frame, signed in without a question", async ({ page }, testInfo) => {
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await expect(frame.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  // Kontext shows the name, the account and the way out; the frame shows the files only.
  await expect(frame.getByText("Schreibzeug", { exact: true })).toHaveCount(0);
  await expect(frame.getByRole("button", { name: "Abmelden" })).toHaveCount(0);
  await expect(frame.locator('button[aria-label$="Konto"]')).toHaveCount(0);
  await expect.poll(async () => (await received(page)).map((message) => message.type)).toContain("ready");
  expect(await received(page)).toContainEqual({ source: "schreibzeug", type: "route", path: "/" });

  // Kontext's theme, its back button and links, its sign-out.
  await tell(page, { type: "theme", theme: "dark" });
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(frame.locator("html")).toHaveCSS("color-scheme", "dark");
  await tell(page, { type: "navigate", path: "/recent" });
  await expect(frame.getByRole("heading", { name: "Zuletzt" })).toBeVisible();
  await expect
    .poll(() => received(page))
    .toContainEqual({ source: "schreibzeug", type: "route", path: "/recent" });
  await tell(page, { type: "navigate", path: "//evil.example/" });
  await tell(page, { type: "logout" });
  await expect.poll(() => received(page)).toContainEqual({ source: "schreibzeug", type: "signed-out" });
  await expect(frame.getByRole("heading", { name: "Anmelden" })).toBeVisible();
});

test("tells Kontext about a new signature request by its id, without the links", async ({
  page,
}, testInfo) => {
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await expect(frame.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  const headers = { origin: E2E_EMBEDDED_URL };
  const uploaded = await page.request.post(`${E2E_EMBEDDED_URL}/api/files`, {
    headers,
    multipart: {
      file: {
        name: "Vertrag.pdf",
        mimeType: "application/pdf",
        buffer: readFileSync(join(import.meta.dirname, "../test-files/formular.pdf")),
      },
    },
  });
  const file = (await uploaded.json()) as { id: string };
  await tell(page, { type: "navigate", path: `/edit/${file.id}` });
  await expect(frame.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await frame.getByRole("menubar").getByRole("menuitem", { name: "Kommentieren", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Unterschriften anfordern …" }).click();
  await frame.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await frame.getByLabel("Name von Person 1").fill("Clara Diehl");
  const clara = `clara-${Date.now()}@example.org`;
  await frame.getByLabel("E-Mail-Adresse von Person 1").fill(clara);
  // Die Links verschickt hier Kontext, obwohl dieser Server einen Mailserver hat (#751).
  await expect(frame.getByLabel("Links per E-Mail verschicken")).toHaveCount(0);
  await frame.getByRole("button", { name: "Feld hinzufügen" }).click();
  await frame.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(frame.getByTestId("signature-request")).toHaveCount(1);

  const listed = await page.request.get(`${E2E_EMBEDDED_URL}/api/signature-requests`);
  const [request] = (await listed.json()) as { id: string; signers: { token: string }[] }[];
  const messages = (await received(page)).filter(({ type }) => type === "signature-request");
  expect(messages).toEqual([{ source: "schreibzeug", type: "signature-request", id: request?.id }]);
  expect(request?.signers[0]?.token).toEqual(expect.any(String));
  expect(JSON.stringify(await received(page))).not.toContain(request?.signers[0]?.token);
  expect(await lettersTo(clara)).toEqual([]);
});

test("a spreadsheet's formula bar follows Kontext's theme, not the device's", async ({ page }, testInfo) => {
  // Ohne Playwrights Vorgabe: Eine emulierte Farbe gilt in jedem Frame, egal was der äußere sagt.
  await page.emulateMedia({ colorScheme: null });
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await frame.getByRole("button", { name: "Neu", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Tabelle" }).click();
  await frame.getByLabel("Name der Tabelle").fill("Theme");
  await frame.getByRole("button", { name: "Anlegen und öffnen" }).click();
  // Die Leiste liegt im Frame der Engine und kennt nur prefers-color-scheme; das folgt dort dem
  // color-scheme des einbettenden Elements (CSS Color Adjustment 1, Editor's Draft, § 2.1 „Opting Into
  // a Preferred Color Scheme“; in der veröffentlichten Fassung steht der Satz noch nicht).
  const bar = frame.frameLocator('[data-testid="engine-frame"]').locator("#formula-bar");
  await expect(frame.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await tell(page, { type: "theme", theme: "light" });
  await expect(bar).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await tell(page, { type: "theme", theme: "dark" });
  await expect(bar).toHaveCSS("background-color", "rgb(9, 9, 11)");
});

test("a dialog that closes by itself leaves the focus in Kontext's page", async ({ page }, testInfo) => {
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  await page.evaluate(() => {
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Suche in Kontext");
    document.body.prepend(field);
  });
  const field = page.getByLabel("Suche in Kontext");
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await frame.getByRole("button", { name: "Neu", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Dokument", exact: true }).click();
  await frame.getByLabel("Name des Dokuments").fill("Brief");
  await frame.getByRole("button", { name: "Anlegen und öffnen", exact: true }).click();
  await expect(frame.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });

  // Der Dialog geht erst zu, wenn der Server geantwortet hat; so lange ist die Person schon woanders.
  let answer = () => {};
  const inKontext = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/\/api\/files/, async (route) => {
    if (route.request().method() === "POST") await inKontext;
    await route.continue();
  });
  await frame.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Neues Dokument", exact: true }).click();
  await frame.getByRole("button", { name: "Anlegen und öffnen", exact: true }).click();
  await field.click();
  answer();
  await expect(frame.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.type("Rechnung");
  await expect(field).toHaveValue("Rechnung");
});

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
  test(`a document that finishes loading leaves the focus in Kontext's page (${name})`, async ({
    page,
  }, testInfo) => {
    await signInAtKontext(page, emailFor(testInfo.title));
    await page.goto(`${E2E_KONTEXT_URL}/host`);
    await page.evaluate(() => {
      const field = document.createElement("input");
      field.setAttribute("aria-label", "Suche in Kontext");
      document.body.prepend(field);
    });
    const field = page.getByLabel("Suche in Kontext");
    const frame = page.frameLocator("iframe[title=Dokumente]");
    await frame.getByTestId("upload-input").setInputFiles(join(import.meta.dirname, "../test-files", name));
    const arrive = await hold(page, "**/sdkjs/*/sdk-all.js*");
    await frame.getByRole("link", { name, exact: true }).click();
    await field.click();
    await page.keyboard.type("Rech");
    await arrive();
    await expect(frame.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
      timeout: 90_000,
    });
    await page.waitForTimeout(1_000);
    await page.keyboard.type("nung");
    await expect(field).toHaveValue("Rechnung");
    expect(await frame.getByTestId("editor-status").getAttribute("data-modified")).toBe("false");

    // Ein Klick ins Dokument holt den Fokus wie immer.
    const engine = frame.getByTestId("engine-frame");
    await engine.click({ position: { x: 300, y: 200 } });
    await expect(field).not.toBeFocused();
    await expect(engine).toBeFocused();
    await page.keyboard.type("x");
    await expect(field).toHaveValue("Rechnung");
  });
}

for (const name of ["hello.docx", "preise.xlsx", "vortrag.pptx", "formular.pdf"]) {
  test(`a document that finishes loading in a background tab has the focus on coming back (${name})`, async ({
    page,
    context,
  }, testInfo) => {
    await signInAtKontext(page, emailFor(testInfo.title));
    await page.goto(`${E2E_KONTEXT_URL}/host`);
    const frame = page.frameLocator("iframe[title=Dokumente]");
    await frame.getByTestId("upload-input").setInputFiles(join(import.meta.dirname, "../test-files", name));
    const arrive = await hold(page, "**/sdkjs/*/sdk-all.js*");
    await frame.getByRole("link", { name, exact: true }).click();
    const status = frame.getByTestId("editor-status");
    await expect(status).toHaveAttribute("data-status", "loading");
    // Playwright lässt sonst jede Seite glauben, sie sei vorn.
    const devtools = await context.newCDPSession(page);
    await devtools.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const other = await context.newPage();
    await other.bringToFront();
    await arrive();
    await expect(status).toHaveAttribute("data-status", "ready", { timeout: 90_000 });
    await other.waitForTimeout(1_000);
    await page.bringToFront();
    await expect(frame.getByTestId("engine-frame")).toBeFocused();
  });
}

test("while a file is being saved, the last link clicked in Kontext counts", async ({ page }, testInfo) => {
  // Eine langsame Verbindung zum Relay: So lange wartet das Speichern (editor-core send-pending.ts).
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => void setTimeout(() => server.send(message), 300));
    server.onMessage((message) => void setTimeout(() => socket.send(message), 300));
  });
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await frame.getByRole("button", { name: "Neu", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Tabelle" }).click();
  await frame.getByLabel("Name der Tabelle").fill("Haushalt");
  await frame.getByRole("button", { name: "Anlegen und öffnen" }).click();
  await expect(frame.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
    timeout: 90_000,
  });
  await frame.getByTestId("engine-frame").click({ position: { x: 300, y: 200 } });
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+s");
  await tell(page, { type: "navigate", path: "/recent" });
  await page.waitForTimeout(300);
  await tell(page, { type: "navigate", path: "/shared" });
  const lastRoute = async () => (await received(page)).filter(({ type }) => type === "route").at(-1);
  await expect.poll(lastRoute).toMatchObject({ path: "/shared" });
});

test("shows the sign-in page in the frame when nobody is signed in at Kontext", async ({ page }) => {
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const frame = page.frameLocator("iframe[title=Dokumente]");
  await expect(frame.getByRole("button", { name: "Anmelden mit Kontext" })).toBeVisible();
});

test("ignores the frame parameter outside a frame", async ({ page }, testInfo) => {
  await signInAtKontext(page, emailFor(testInfo.title));
  await page.goto(`${E2E_EMBEDDED_URL}/login`);
  await page.getByRole("button", { name: "Anmelden mit Kontext" }).click();
  await expect(page.getByRole("heading", { name: "Meine Dateien" })).toBeVisible();
  await page.goto(`${E2E_EMBEDDED_URL}/?embedded=kontext`);
  await expect(page.getByText("Schreibzeug", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Abmelden" })).toBeVisible();
});
