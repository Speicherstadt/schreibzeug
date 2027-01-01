import {
  type Browser,
  type Download,
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { unzipSync } from "fflate";
import { documentXml } from "./docx";

/** The newest version on the server, as bytes. */
export const storedDocx = async (page: Page, fileId: string): Promise<Uint8Array> => {
  const response = await page.request.get(`/api/files/${fileId}/content`);
  expect(response.ok()).toBe(true);
  return new Uint8Array(await response.body());
};

/**
 * Steps through the app as a person would. Every test works in a folder of its own, so tests run
 * in parallel against one server without seeing each other's files.
 */

/** The engine reports its errors only to the console; keep them for the failure message. */
export const collectErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  return errors;
};

const fillNameDialog = async (page: Page, label: string, name: string, confirm: string) => {
  const input = page.getByLabel(label);
  await input.fill(name);
  await page.getByRole("button", { name: confirm, exact: true }).click();
};

export const row = (page: Page, name: string) => page.locator(`tr[data-node="${name}"]`);

export type Credentials = { name: string; email: string; password: string };

/** An account of its own for every run of a test, also with --repeat-each and on a retry. */
export const credentialsFor = (testInfo: TestInfo): Credentials => {
  const key = `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`;
  return { name: "Anna Berger", email: `${key}@example.org`, password: "geheim-genug" };
};

/**
 * Creates the account through the API; `page.request` shares the browser's cookies, so the page
 * is signed in afterwards. Signing up through the form is tested once, in accounts.spec.ts.
 */
export const signUp = async (page: Page, credentials: Credentials) => {
  const response = await page.request.post("/api/auth/sign-up/email", { data: credentials });
  expect(response.ok(), await response.text()).toBe(true);
};

export const signIn = async (page: Page, { email, password }: Credentials) => {
  const response = await page.request.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), await response.text()).toBe(true);
};

/** A second person, in a browser of their own, with an account of their own. */
export const signUpBen = async (
  browser: Browser,
  testInfo: TestInfo,
): Promise<{ page: Page; email: string }> => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signUp(page, { name: "Ben Krämer", email, password: own.password });
  return { page, email };
};

/** Shares the row's folder or file through its dialog. */
export const share = async (
  page: Page,
  name: string,
  email: string,
  role: "Darf bearbeiten" | "Darf ansehen",
) => {
  await page.getByRole("button", { name: `${name} teilen` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-Mail des Kontos").fill(email);
  await dialog.getByLabel("Recht", { exact: true }).selectOption({ label: role });
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog.locator(`[data-share="${email}"]`)).toContainText("Ben Krämer");
  await dialog.getByRole("button", { name: "Fertig" }).click();
};

/**
 * Signs up the test's own account, creates a folder named after the test in "Meine Dateien" and
 * opens it.
 */
export const openOwnFolder = async (page: Page, testInfo: TestInfo): Promise<string> => {
  await signUp(page, credentialsFor(testInfo));
  const name = `${testInfo.title.slice(0, 40)} ${testInfo.testId.slice(0, 8)}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await fillNameDialog(page, "Name des Ordners", name, "Anlegen");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  return name;
};

/**
 * Eine Rückfrage, wie ein Screenreader sie beim Öffnen vorliest (#354): Die Folgen sind die Beschreibung
 * des Dialogs, und der Fokus steht auf „Abbrechen“.
 */
export const expectQuestion = async (dialog: Locator, consequences: string) => {
  await expect(dialog).toHaveAccessibleDescription(consequences);
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
};

export const createFolder = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await fillNameDialog(page, "Name des Ordners", name, "Anlegen");
  // The dialog is closed and the list shows the folder before the next step clicks anything.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, name)).toBeVisible();
};

export const upload = async (page: Page, path: string, name: string) => {
  await page.getByTestId("upload-input").setInputFiles(path);
  await expect(row(page, name)).toBeVisible();
};

/** The menu "…" at the end of a row, with what one may do with that file or folder. */
export const rowMenuButton = (page: Page, name: string) =>
  row(page, name).getByRole("button", { name: `Aktionen für ${name}`, exact: true });

/** Opens a row's menu "…" and chooses `action` ("Umbenennen", "Kopie erstellen", …). */
export const rowAction = async (page: Page, name: string, action: string) => {
  await rowMenuButton(page, name).click();
  await page
    .getByRole("menu", { name: `Aktionen für ${name}`, exact: true })
    .getByRole("menuitem", { name: action, exact: true })
    .click();
};

export const rename = async (page: Page, from: string, to: string) => {
  await rowAction(page, from, "Umbenennen");
  await fillNameDialog(page, "Neuer Name", to, "Umbenennen");
};

const NAME_LABELS = {
  Dokument: "Name des Dokuments",
  Tabelle: "Name der Tabelle",
  Präsentation: "Name der Präsentation",
  "Notiz (Markdown)": "Name der Notiz",
  Textdatei: "Name der Textdatei",
} as const;

/** "Neu" → Dokument, Tabelle, Präsentation, Notiz or Textdatei, named, created and opened. */
export const createFile = async (page: Page, kind: keyof typeof NAME_LABELS, name: string) => {
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: kind }).click();
  await fillNameDialog(page, NAME_LABELS[kind], name, "Anlegen und öffnen");
};

export const createDocument = (page: Page, name: string) => createFile(page, "Dokument", name);

/** An entry of a menu: an action, a switch, or one of a choice (ui/menu.tsx). */
export const menuEntry = (menu: Locator, name: string, exact = false): Locator =>
  menu
    .getByRole("menuitem", { name, exact })
    .or(menu.getByRole("menuitemcheckbox", { name, exact }))
    .or(menu.getByRole("menuitemradio", { name, exact }))
    .first();

/** Waits until the editor has opened the document, and fails with the engine's errors if it did not. */
export const expectEditorReady = async (page: Page, errors: string[]) => {
  const status = page.getByTestId("editor-status");
  await expect(status).not.toHaveAttribute("data-status", "loading", { timeout: 90_000 });
  if ((await status.getAttribute("data-status")) !== "ready") {
    throw new Error(
      `The document did not open: ${await page.getByTestId("save-notice").textContent()}\n${errors.join("\n")}`,
    );
  }
};

/**
 * A second editor: a browser context of its own, signed in and opening the same file by its
 * address: the same account on another device (sharing.spec.ts has two accounts).
 */
export const openAs = async (
  browser: Browser,
  url: string,
  testInfo: TestInfo,
): Promise<{ page: Page; errors: string[] }> => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return { page, errors };
};

export const openDocument = async (page: Page, name: string, errors: string[]) => {
  await page.getByRole("link", { name, exact: true }).click();
  await expectEditorReady(page, errors);
};

/**
 * Ob der Fokus anderthalb Sekunden lang in jedem Bild im offenen Dialog liegt: Die Engine nimmt ihn sich am
 * Ende des Ladens und auch kurz danach (#211, #437).
 */
export const focusStaysInDialog = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const end = performance.now() + 1_500;
        const check = () => {
          if (!document.querySelector("dialog:modal")?.contains(document.activeElement)) resolve(false);
          else if (performance.now() > end) resolve(true);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );

/**
 * Hält Anfragen zurück, wie auf einer langsamen Leitung, bis das Ergebnis aufgerufen wird. Das prüft auch, dass
 * eine wartete: Träfe das Muster nichts, wäre das Dokument womöglich schon zu früh fertig.
 */
export const hold = async (page: Page, url: string) => {
  let arrive = () => {};
  let isHeld = false;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(url, async (route) => {
    isHeld = true;
    await arrived;
    await route.continue();
  });
  return async () => {
    await expect.poll(() => isHeld).toBe(true);
    arrive();
  };
};

/** The id of the file open in the editor, from the URL /edit/<id>. */
export const openFileId = (page: Page): string => {
  const id = new URL(page.url()).pathname.match(/^\/edit\/([0-9a-f-]{36})$/)?.[1];
  if (!id) throw new Error(`Not in the editor: ${page.url()}`);
  return id;
};

/**
 * The text the engine shows, read from its document model (word/Editor/DocumentContentBase.js
 * GetText; word/api.js keeps the API on `window.editor`). Only a test looks there.
 */
export const documentText = async (page: Page): Promise<string> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as { editor?: { WordControl: { m_oLogicDocument: { GetText(): string } } } }
    ).editor;
    return engine?.WordControl.m_oLogicDocument.GetText() ?? "";
  });
};

/** Saves to the server and waits until the server has the new version and the editor says so. */
export const save = async (page: Page) => {
  const stored = page.waitForResponse(
    (response) => response.request().method() === "PUT" && response.url().endsWith("/content"),
  );
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await stored).ok()).toBe(true);
  const status = page.getByTestId("editor-status");
  await expect(status).toHaveAttribute("data-modified", "false");
  await expect(status).toHaveText("Gespeichert");
};

/** The main document part of the newest version on the server. */
export const storedXml = async (page: Page, fileId: string): Promise<string> =>
  documentXml(await storedDocx(page, fileId));

export const browserOf = (page: Page) => page.context().browser()?.browserType().name();

/**
 * Gibt dem Dateidialog, den `open` öffnet, ein PNG als logo.png. In Firefox ohne Playwrights
 * Dateidialog: Der meldet dort erst `cancel` und setzt die Dateien danach
 * (juggler/content/TargetRegistry.js), und `pickFile` nimmt `cancel` zu Recht als Abbruch (#159).
 * Der Test fängt deshalb nur dort den Klick auf das Datei-Feld ab und setzt die Datei direkt.
 */
export const chooseImage = async (page: Page, open: () => Promise<void>, png: Uint8Array) => {
  const file = { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(png) };
  if (browserOf(page) !== "firefox") {
    const chooser = page.waitForEvent("filechooser");
    await open();
    await (await chooser).setFiles(file);
    return;
  }
  await page.evaluate(() => {
    const pending = window as unknown as { fileInput?: HTMLInputElement | undefined };
    const click = HTMLInputElement.prototype.click;
    pending.fileInput = undefined;
    HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
      if (this.type !== "file") return click.call(this);
      HTMLInputElement.prototype.click = click;
      pending.fileInput = this;
    };
  });
  await open();
  const input = (
    await page.waitForFunction(
      () => (window as unknown as { fileInput?: HTMLInputElement | undefined }).fileInput,
    )
  ).asElement();
  if (!input) throw new Error("No file input was clicked.");
  await input.setInputFiles(file);
};

/** „Einfügen → Bild …“, das den Dateidialog des Browsers öffnet. */
export const openImageDialog = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Bild …" }).click();
};

/** Einfügen → Bild … in the menu bar, with the image given to the browser's file dialog. */
export const insertImageFromMenu = async (page: Page, png: Uint8Array) => {
  await chooseImage(page, () => openImageDialog(page), png);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
};

/**
 * Der Download, den `start` auslöst, mit dem Namen, den die Seite ihm gibt. Playwrights WebKit unter
 * Linux macht in `suggestedFilename()` aus Leerzeichen `_`, auch ohne Schreibzeug (#159); dort zählt
 * das `download`-Attribut des angeklickten Links.
 */
export const downloadWithName = async (
  page: Page,
  start: () => Promise<void>,
): Promise<{ file: Download; name: string }> => {
  const webkit = browserOf(page) === "webkit";
  if (webkit) {
    await page.evaluate(() => {
      const clicked = window as unknown as { downloadName?: string | undefined };
      const click = HTMLAnchorElement.prototype.click;
      clicked.downloadName = undefined;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        HTMLAnchorElement.prototype.click = click;
        clicked.downloadName = this.download;
        click.call(this);
      };
    });
  }
  const download = page.waitForEvent("download");
  await start();
  const file = await download;
  const name = webkit
    ? await page.evaluate(
        () => (window as unknown as { downloadName?: string | undefined }).downloadName ?? "",
      )
    : file.suggestedFilename();
  return { file, name };
};

/** The images in the stored Office file (word/media, xl/media, ppt/media). */
export const storedMedia = async (page: Page, fileId: string): Promise<Uint8Array[]> =>
  Object.entries(unzipSync(await storedDocx(page, fileId)))
    .filter(([name]) => /^(word|xl|ppt)\/media\//.test(name))
    .map(([, bytes]) => bytes);

/**
 * Switches the spell checker off in this browser (apps/web src/settings/spell-check.ts), for
 * pictures that must not change with the dictionaries' red underlines.
 */
export const withoutSpellCheck = (page: Page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem("schreibzeug.spellcheck", "off");
    } catch {
      // The frames of the engine have no say here.
    }
  });

/**
 * The clipboard refuses to write, as it does over plain http or without the permission: the page
 * must say so instead of failing silently. Only `writeText` is replaced, in the page that calls it.
 */
export const denyClipboard = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")),
    });
  });

export const goOffline = async (page: Page) => {
  // Braucht einen Rechner mit Netz: Ist Chromium schon vorher offline, kommt kein `offline`.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
};

export const goOnline = async (page: Page) => {
  await page.context().setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
};
