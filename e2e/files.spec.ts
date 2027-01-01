import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page, type Route, test } from "@playwright/test";
import {
  collectErrors,
  createDocument,
  createFolder,
  downloadWithName,
  expectEditorReady,
  focusStaysInDialog,
  openDocument,
  openOwnFolder,
  rename,
  row,
  rowAction,
  rowMenuButton,
  upload,
} from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const umsatzXlsx = join(import.meta.dirname, "../test-files/umsatz.xlsx");

/**
 * Readable for someone who looks, not only there: wider than a word (not `sr-only`) and not faded
 * out with the row's buttons. Playwright's `toBeVisible` counts both as visible.
 */
const readable = (target: Locator) =>
  target.evaluate((element) => {
    let opacity = 1;
    for (let each: Element | null = element; each; each = each.parentElement)
      opacity *= Number(getComputedStyle(each).opacity);
    return element.getBoundingClientRect().width > 60 && opacity > 0.9;
  });

/** The names in the table, top to bottom. */
const rowNames = (page: Page) =>
  page
    .getByTestId("node-table")
    .locator("tbody tr")
    .evaluateAll((rows) => rows.map((each) => each.getAttribute("data-node")));

test.describe("files", () => {
  test("goes into a folder and back along the path", async ({ page }, testInfo) => {
    const own = await openOwnFolder(page, testInfo);
    await createFolder(page, "Innen");
    await page.getByRole("link", { name: "Innen", exact: true }).click();

    const path = page.getByRole("navigation", { name: "Pfad" });
    await expect(path).toContainText(`Meine Dateien${own}Innen`);
    await expect(page.getByTestId("node-table-empty")).toContainText("Dieser Ordner ist leer.");

    await path.getByRole("link", { name: own, exact: true }).click();
    await expect(row(page, "Innen")).toBeVisible();
  });

  test("uploads a file and says why a second one with the same name is refused", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await expect(row(page, "hello.docx")).toContainText("KB");

    await page.getByTestId("upload-input").setInputFiles(helloDocx);
    await expect(page.getByRole("alert")).toContainText(
      "hello.docx: In diesem Ordner gibt es schon etwas mit diesem Namen.",
    );
  });

  test("creates a blank document and opens it", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    const own = await openOwnFolder(page, testInfo);
    await createDocument(page, "Brief");

    await expectEditorReady(page, errors);
    await expect(page.getByLabel("Dateiname")).toHaveValue("Brief");

    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(own);
    await expect(row(page, "Brief.docx")).toBeVisible();
  });

  test("renames, and keeps the name when it is taken", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Alt");
    await createFolder(page, "Belegt");

    await rename(page, "Alt", "Belegt");
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      "In diesem Ordner gibt es schon etwas mit diesem Namen.",
    );
    await page.getByRole("button", { name: "Abbrechen", exact: true }).click();

    await rename(page, "Alt", "Neu");
    await expect(row(page, "Neu")).toBeVisible();
    await expect(row(page, "Alt")).toHaveCount(0);
  });

  test("moves a folder to the trash and brings it back", async ({ page }, testInfo) => {
    const own = await openOwnFolder(page, testInfo);
    await createFolder(page, "Weg damit");

    await createFolder(page, "Bleibt");
    await rowAction(page, "Weg damit", "In den Papierkorb");
    await expect(row(page, "Weg damit")).toHaveCount(0);
    // Said and seen; the keyboard goes on in the list, not at the top of the page.
    await expect(page.getByTestId("node-table-status")).toHaveText("„Weg damit“ in den Papierkorb gelegt");
    await expect(row(page, "Bleibt").getByRole("link", { name: "Bleibt" })).toBeFocused();

    await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
    await page.getByRole("button", { name: "Weg damit wiederherstellen" }).click();
    await expect(row(page, "Weg damit")).toHaveCount(0);

    await page.getByRole("link", { name: "Meine Dateien", exact: true }).click();
    await page.getByRole("link", { name: own, exact: true }).click();
    await expect(row(page, "Weg damit")).toBeVisible();
  });

  test("a slow move to the trash leaves the focus where the user went", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Weg damit");
    await createFolder(page, "Bleibt");

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/nodes/*/trash", async (route) => {
      await held;
      await route.continue();
    });
    await rowAction(page, "Weg damit", "In den Papierkorb");
    // While the server takes its time, the user goes on to the search.
    const search = page.getByRole("searchbox");
    await search.focus();
    release();
    await expect(row(page, "Weg damit")).toHaveCount(0);
    await expect(page.getByTestId("node-table-status")).toHaveText("„Weg damit“ in den Papierkorb gelegt");
    await expect(search).toBeFocused();
  });

  test("moves a folder into another one through the folder picker", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Ziel");
    await createFolder(page, "Wandert");

    await rowAction(page, "Wandert", "Verschieben");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Ordner Wandert öffnen" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
    await expect(dialog.getByTestId("move-target")).toHaveText("Ziel");
    await dialog.getByRole("button", { name: "Hierher verschieben" }).click();

    await expect(row(page, "Wandert")).toHaveCount(0);
    await page.getByRole("link", { name: "Ziel", exact: true }).click();
    await expect(row(page, "Wandert")).toBeVisible();
  });

  test("a renaming or a move that goes through clears the failure above the table", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await createFolder(page, "Ziel");
    await page.route("**/api/files/*/copy", (route) => route.fulfill({ status: 500, body: "kaputt" }));
    const alert = page.getByRole("alert");

    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(alert).toHaveCount(1);
    await rename(page, "hello.docx", "umbenannt.docx");
    await expect(row(page, "umbenannt.docx")).toBeVisible();
    await expect(alert).toHaveCount(0);

    await rowAction(page, "umbenannt.docx", "Kopie erstellen");
    await expect(alert).toHaveCount(1);
    await rowAction(page, "umbenannt.docx", "Verschieben");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
    await expect(dialog.getByTestId("move-target")).toHaveText("Ziel");
    await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
    await expect(row(page, "umbenannt.docx")).toHaveCount(0);
    await expect(alert).toHaveCount(0);
  });

  test("lists the versions of a file and restores an older one", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    // A second version, as a save from the editor would store it.
    const saved = await page.request.put(`/api/files/${fileId}/content`, {
      data: Buffer.from("zweite Fassung"),
    });
    expect(saved.ok()).toBe(true);
    await page.reload();

    await rowAction(page, "hello.docx", "Versionen");
    const versions = page.getByRole("list", { name: "Versionen" });
    await expect(versions.getByRole("listitem")).toHaveCount(2);
    await expect(versions.locator('[data-version="2"]')).toContainText("aktuell");
    // A kept version is never thinned out; the dialog marks it.
    await page.getByRole("button", { name: "Version 1 behalten" }).click();
    await expect(versions.locator('[data-version="1"]')).toContainText("behalten");
    await expect(page.getByRole("button", { name: "Version 1 nicht mehr behalten" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "Version 1 wiederherstellen" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const content = await page.request.get(`/api/files/${fileId}/content`);
    expect(new Uint8Array(await content.body())).toEqual(new Uint8Array(await readFile(helloDocx)));
    await rowAction(page, "hello.docx", "Versionen");
    await expect(versions.getByRole("listitem")).toHaveCount(3);
    await expect(versions.locator('[data-version="3"]')).toContainText("aktuell");
  });

  test("shows who saved a version and opens an older one to look at only", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    // A second version, saved with the same session as from the editor.
    const saved = await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) });
    expect(saved.ok()).toBe(true);
    await page.reload();

    await rowAction(page, "hello.docx", "Versionen");
    const versions = page.getByRole("list", { name: "Versionen" });
    await expect(versions.locator('[data-version="1"]')).toContainText("Anna Berger");
    await expect(versions.locator('[data-version="2"]')).toContainText("Anna Berger");

    // Looking at an old version joins no editing session and can save nothing.
    const sockets: string[] = [];
    page.on("websocket", (socket) => sockets.push(socket.url()));
    await page.getByRole("link", { name: "Version 1 ansehen" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}\\?version=1$`));
    await expectEditorReady(page, errors);
    const bar = page.getByRole("region", { name: "Ältere Version" });
    await expect(bar).toContainText("Version 1 vom");
    await expect(bar).toContainText("Anna Berger");
    await expect(page.getByTestId("editor-status")).toContainText("Nur ansehen");
    expect(sockets.filter((url) => url.includes("/api/collab/") || url.includes("/api/agent/"))).toEqual([]);

    await bar.getByRole("button", { name: "Zur aktuellen Version" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    await expectEditorReady(page, errors);
    await expect(page.getByRole("region", { name: "Ältere Version" })).toHaveCount(0);

    // Restoring from the view makes it the newest and opens that.
    await page.goto(`/edit/${fileId}?version=1`);
    await expectEditorReady(page, errors);
    await page
      .getByRole("region", { name: "Ältere Version" })
      .getByRole("button", { name: "Wiederherstellen" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    await expectEditorReady(page, errors);
    const list = await (await page.request.get(`/api/files/${fileId}/versions`)).json();
    expect(list[0]).toMatchObject({ number: 3, author: { name: "Anna Berger", token: false } });
  });

  test("a copy that fails in the editor says so each time, and goes with the next that succeeds", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    // Ohne Trennstelle, damit ein langer Name bei 360 px umbrechen muss.
    const name = `${"Rahmenvertrag_".repeat(8)}.docx`;
    await rename(page, "hello.docx", name);
    await openDocument(page, name, errors);
    const unhandled: string[] = [];
    page.on("pageerror", (error) => unhandled.push(error.message));
    await page.route("**/api/files/*/copy", (route) => route.abort("connectionrefused"));
    const copy = async () => {
      await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
      await page.getByRole("menuitem", { name: "Kopie erstellen" }).click();
    };
    await copy();
    const failure = page.getByRole("alert");
    await expect(failure).toHaveText(
      `Keine Antwort vom Server: Von „Rahmenvertrag_Rahm…rtrag_.docx“ gibt es vielleicht schon eine Kopie.`,
      {
        timeout: 3_000,
      },
    );
    // Derselbe Text noch einmal ist eine neue Meldung, sonst sagte ein Screenreader ihn nicht an.
    await failure.evaluate((element) => element.setAttribute("data-first", ""));
    await copy();
    await expect(page.locator("[data-first]")).toHaveCount(0);
    await expect(failure).toBeVisible();
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.unroute("**/api/files/*/copy");
    const opened = page.waitForEvent("popup");
    await copy();
    await opened;
    await expect(failure).toHaveCount(0, { timeout: 1_000 });
    expect(unhandled).toEqual([]);
  });

  test("a rename that fails in the editor says why each time, and no message is announced twice", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    await page.route("**/api/files/*/copy", (route) => route.abort("connectionrefused"));
    await page.route("**/api/nodes/*", (route) =>
      route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
    );
    // Was ein Screenreader hört: jedes neue `role="alert"` und jeder neue Text darin.
    await page.evaluate(() => {
      const texts = new Map<Element, string | null>();
      const heard: string[] = [];
      Object.assign(window, { heard });
      new MutationObserver(() => {
        const alerts = [...document.querySelectorAll("header [role=alert]")];
        for (const gone of [...texts.keys()].filter((each) => !alerts.includes(each))) texts.delete(gone);
        for (const alert of alerts) {
          if (texts.get(alert) !== alert.textContent) heard.push(alert.textContent ?? "");
          texts.set(alert, alert.textContent);
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    const renameTo = async (name: string) => {
      const title = page.getByRole("textbox", { name: "Dateiname" });
      await title.fill(name);
      await title.press("Enter");
      await expect(title).toHaveValue(name);
    };
    const copyFailed = "Keine Antwort vom Server: Von „hello.docx“ gibt es vielleicht schon eine Kopie.";
    const renameFailed = "Keine Antwort vom Server: „hello.docx“ ist vielleicht schon umbenannt.";
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    await page.getByRole("menuitem", { name: "Kopie erstellen" }).click();
    await expect.poll(heard).toEqual([copyFailed]);
    await renameTo("Neu");
    await expect.poll(heard).toEqual([copyFailed, renameFailed]);
    await renameTo("Neu");
    await expect.poll(heard).toEqual([copyFailed, renameFailed, renameFailed]);
    // Beide stehen da; die zum Umbenennen bleibt, bis der Name verworfen ist, und keine kommt dabei noch einmal.
    const alerts = page.locator("header").getByRole("alert");
    await expect(alerts).toHaveText([renameFailed, copyFailed]);
    await expect(alerts).toHaveText([renameFailed], { timeout: 20_000 });
    await page.getByRole("textbox", { name: "Dateiname" }).press("Escape");
    await expect(alerts).toHaveCount(0);
    expect(await heard()).toEqual([copyFailed, renameFailed, renameFailed]);
    // Gelingt das Umbenennen, ist die Meldung vom Fehlversuch davor gleich fort.
    await renameTo("Neu");
    await expect(alerts).toHaveText([renameFailed]);
    await page.unroute("**/api/nodes/*");
    await page.getByRole("textbox", { name: "Dateiname" }).fill("Neu");
    await page.getByRole("textbox", { name: "Dateiname" }).press("Enter");
    await expect(alerts).toHaveCount(0, { timeout: 1_000 });
  });

  test("a rename in the editor whose answer was lost shows the new name once the server has it", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    await page.route("**/api/nodes/*", async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      await route.fetch();
      await route.abort("connectionreset");
    });
    const title = page.getByRole("textbox", { name: "Dateiname" });
    await title.fill("Neu");
    await title.press("Enter");
    // Die Meldung geht von selbst, sobald der Server den Namen bestätigt.
    await expect(page.locator("header").getByRole("alert")).toHaveCount(0);
    await expect(title).toHaveValue("Neu");
    await title.press("Escape");
    // Escape führt zum gespeicherten Namen zurück.
    await expect(title).toHaveValue("Neu");
  });

  test("a rename whose answer was lost takes its message back also while someone types on", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    const held: Route[] = [];
    await page.route("**/api/nodes/*", (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      held.push(route);
    });
    const title = page.getByRole("textbox", { name: "Dateiname" });
    await title.fill("Neu");
    await title.press("Enter");
    await expect.poll(() => held.length).toBe(1);
    await title.fill("Neu und mehr");
    await held[0]?.fetch();
    await held[0]?.abort("connectionreset");
    await page.waitForTimeout(1_500);
    await expect(page.locator("header").getByRole("alert")).toHaveCount(0);
    await expect(title).toHaveValue("Neu und mehr");
  });

  test("a new file from the editor's menu says that it may have worked when only the answer was lost", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await openDocument(page, "hello.docx", errors);
    await page.route("**/api/files/blank", (route) => route.abort("connectionreset"));
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    await page.getByRole("menuitem", { name: "Neue Notiz" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Anlegen und öffnen" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      "Keine Antwort vom Server: Vielleicht hat es trotzdem geklappt. Sieh in der Dateiliste nach.",
    );
  });

  test("restoring in the version view is named once, and what it does is its description", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    const fileId = await row(page, "hello.docx").getAttribute("data-id");
    const saved = await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) });
    expect(saved.ok()).toBe(true);
    await page.goto(`/edit/${fileId}?version=1`);
    const restore = page
      .getByRole("region", { name: "Ältere Version" })
      .getByRole("button", { name: /^Wiederherstellen/ });
    await expect(restore).toHaveAccessibleName("Wiederherstellen");
    await expect(restore).toHaveAccessibleDescription(
      "Legt eine neue Version mit diesem Inhalt an; die übrigen bleiben.",
    );
  });

  test("the version view says where it is, marks the shown version and finds its way out", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    const folder = page.url();
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    expect(
      (await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) })).ok(),
    ).toBe(true);
    const bar = page.getByRole("region", { name: "Ältere Version" });

    // A version that does not exist (thinned out, an old link) says so at once, with a way out.
    await page.goto(`/edit/${fileId}?version=99`);
    await expect(page.getByText("Diese Version gibt es nicht.")).toBeVisible({ timeout: 3_000 });
    await expect(bar.getByRole("button", { name: "Wiederherstellen" })).toHaveCount(0);
    await bar.getByRole("button", { name: "Zur aktuellen Version" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    await expectEditorReady(page, errors);

    // The current version is not an older one: its link opens the editor as usual.
    await page.goto(`/edit/${fileId}?version=2`);
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    await expectEditorReady(page, errors);
    await expect(bar).toHaveCount(0);

    // Opened from the dialog, the focus goes to the bar, which says what restoring does.
    await page.goto(folder);
    await rowAction(page, "hello.docx", "Versionen");
    await page.getByRole("link", { name: "Version 1 ansehen" }).press("Enter");
    await expectEditorReady(page, errors);
    await expect(bar).toBeFocused();
    const restore = bar.getByRole("button", { name: "Wiederherstellen" });
    await expect(restore).toHaveAccessibleDescription(/neue Version/);

    // The dialog marks the version on screen, with the date as the bar writes it.
    const date = (await bar.textContent())?.match(/vom (.+?) ·/)?.[1] ?? "";
    expect(date).not.toBe("");
    const menubar = page.getByRole("menubar");
    await menubar.getByRole("menuitem", { name: "Datei", exact: true }).click();
    // A copy would be of the newest version, not of this one: not offered here.
    await expect(page.getByRole("menuitem", { name: "Kopie erstellen" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Versionen …" }).click();
    const versions = page.getByRole("list", { name: "Versionen" });
    await expect(versions.locator('[data-version="1"]')).toContainText("angezeigt");
    await expect(versions.locator('[data-version="1"]')).toContainText(date);
    await expect(page.getByRole("link", { name: "Version 1 ansehen" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Escape belongs to the dialog only while it is open and holds the focus.
    await expect(versions).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelector("dialog[open]")?.contains(document.activeElement)),
      )
      .toBe(true);
    expect(await focusStaysInDialog(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(versions).toBeHidden();

    await restore.click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    await expect(page.getByRole("status").filter({ hasText: "Version 1 wiederhergestellt" })).toBeVisible();
  });

  test("the version view lets a click into the document keep the focus", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    expect(
      (await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) })).ok(),
    ).toBe(true);
    await page.goto(`/edit/${fileId}?version=1`);
    await expectEditorReady(page, errors);
    const bar = page.getByRole("region", { name: "Ältere Version" });
    await expect(bar).toBeFocused();

    // A click into the document is the first use: the focus stays in its frame, not back on the bar.
    const engine = page.getByTestId("engine-frame");
    const box = await engine.boundingBox();
    if (!box) throw new Error("no engine frame");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
    await expect(engine).toBeFocused();
  });

  test("says a restore from the version bar once, not again after a reload", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    expect(
      (await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) })).ok(),
    ).toBe(true);
    await page.goto(`/edit/${fileId}?version=1`);
    await expectEditorReady(page, errors);
    const bar = page.getByRole("region", { name: "Ältere Version" });
    await bar.getByRole("button", { name: "Wiederherstellen" }).click();
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}$`));
    const restored = page.getByRole("status").filter({ hasText: "Version 1 wiederhergestellt" });
    await expect(restored).toBeVisible();
    await page.reload();
    // Watched from the first moment: the announcement goes away by itself after a few seconds.
    const seen = page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const check = () => document.body.textContent.includes("Version 1 wiederhergestellt");
          const observer = new MutationObserver(() => check() && resolve(true));
          observer.observe(document.body, { childList: true, subtree: true, characterData: true });
          setTimeout(() => resolve(check()), 4_000);
        }),
    );
    expect(await seen).toBe(false);
    await expectEditorReady(page, errors);
  });

  test("sorts by a column with the mouse and the keyboard, says so and keeps it", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await upload(page, umsatzXlsx, "umsatz.xlsx");
    await createFolder(page, "Zettel");
    await createFolder(page, "Akten");
    const name = page.getByRole("columnheader", { name: "Name" });
    const size = page.getByRole("columnheader", { name: "Größe" });
    const status = page.getByTestId("node-table-status");
    // A folder is listed A to Z, folders on top, as the server sends it.
    await expect(name).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(() => rowNames(page)).toEqual(["Akten", "Zettel", "hello.docx", "umsatz.xlsx"]);

    await size.getByRole("button").click();
    await expect(size).toHaveAttribute("aria-sort", "descending");
    await expect(name).not.toHaveAttribute("aria-sort");
    await expect(status).toHaveText("Sortiert nach Größe, absteigend");
    // umsatz.xlsx has 2.4 KB, hello.docx 1.8 KB.
    await expect.poll(() => rowNames(page)).toEqual(["Akten", "Zettel", "umsatz.xlsx", "hello.docx"]);

    await name.getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect(name).toHaveAttribute("aria-sort", "ascending");
    await page.keyboard.press("Space");
    await expect(name).toHaveAttribute("aria-sort", "descending");
    await expect(status).toHaveText("Sortiert nach Name, absteigend");
    await expect.poll(() => rowNames(page)).toEqual(["Zettel", "Akten", "umsatz.xlsx", "hello.docx"]);

    await page.reload();
    await expect(name).toHaveAttribute("aria-sort", "descending");
    await expect.poll(() => rowNames(page)).toEqual(["Zettel", "Akten", "umsatz.xlsx", "hello.docx"]);
    // Nothing was changed by hand after the page loaded: nothing to announce.
    await expect(status).toHaveText("");
  });

  test("copies a file and downloads it from its row", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await createFolder(page, "Ablage");

    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(row(page, "hello (Kopie).docx")).toBeVisible();
    // Seen as well as heard: a copy that lands elsewhere would not show in this list.
    const status = page.getByTestId("node-table-status");
    await expect(status).toHaveText("„hello (Kopie).docx“ angelegt");
    expect(await readable(status)).toBe(true);
    // The focus goes back to the button that opened the menu, not to the top of the page.
    await expect(rowMenuButton(page, "hello.docx")).toBeFocused();

    const { file, name } = await downloadWithName(page, () =>
      rowAction(page, "hello (Kopie).docx", "Herunterladen"),
    );
    expect(name).toBe("hello (Kopie).docx");
    expect(new Uint8Array(await readFile(await file.path()))).toEqual(
      new Uint8Array(await readFile(helloDocx)),
    );

    // The newest version, not the first one.
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    const saved = await page.request.put(`/api/files/${fileId}/content`, {
      data: Buffer.from("zweite Fassung"),
    });
    expect(saved.ok()).toBe(true);
    const newest = page.waitForEvent("download");
    await rowAction(page, "hello.docx", "Herunterladen");
    expect(await readFile(await (await newest).path(), "utf8")).toBe("zweite Fassung");

    // A copy that fails says why, where it is seen, not only on hover.
    await page.route("**/api/files/*/copy", (route) => route.fulfill({ status: 500, body: "kaputt" }));
    await rowAction(page, "hello.docx", "Kopie erstellen");
    const alert = page.getByRole("alert");
    await expect(alert).toContainText(
      "Kopie von „hello.docx“ fehlgeschlagen: Der Server antwortet nicht wie erwartet (HTTP 500).",
    );
    await page.mouse.move(0, 0);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    expect(await readable(alert)).toBe(true);
    // The same failure again is a new alert, heard again; it stays until it is closed.
    await alert.evaluate((element) => element.setAttribute("data-heard", ""));
    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(page.locator('[role="alert"]:not([data-heard])')).toHaveCount(1);
    await page.waitForTimeout(6500);
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Schließen" }).click();
    await expect(alert).toHaveCount(0);
    // Any action that then succeeds clears it (docs/internals/files-internals.md), here a download …
    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(alert).toHaveCount(1);
    const cleared = page.waitForEvent("download");
    await rowAction(page, "hello.docx", "Herunterladen");
    await cleared;
    await expect(alert).toHaveCount(0);
    // … and so does going into another folder, where the failure is not.
    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(alert).toHaveCount(1);
    await page.getByRole("link", { name: "Ablage", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ablage");
    await expect(alert).toHaveCount(0);
    await page.goBack();
    await page.unroute("**/api/files/*/copy");

    // The menu with the keyboard (APG menu button): the first entry gets the focus, Escape goes back.
    await rowMenuButton(page, "hello.docx").focus();
    await page.keyboard.press("Enter");
    const rowMenu = page.getByRole("menu", { name: "Aktionen für hello.docx" });
    await expect(rowMenu.getByRole("menuitem", { name: "Herunterladen" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rowMenu.getByRole("menuitem", { name: "Kopie erstellen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rowMenu).toHaveCount(0);
    await expect(rowMenuButton(page, "hello.docx")).toBeFocused();

    // A folder is neither copied nor downloaded (a ZIP is not part of #148).
    await rowMenuButton(page, "Ablage").click();
    const menu = page.getByRole("menu", { name: "Aktionen für Ablage" });
    await expect(menu.getByRole("menuitem", { name: "Umbenennen" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Herunterladen" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Kopie erstellen" })).toHaveCount(0);
  });
});
