import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { createFolder, hold, openOwnFolder, row, rowMenuButton, upload } from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");
const umsatzXlsx = join(import.meta.dirname, "../test-files/umsatz.xlsx");

/** The box in front of a row, named after it. */
const box = (page: Page, name: string) =>
  row(page, name).getByRole("checkbox", { name: `${name} auswählen` });
const allBox = (page: Page) => page.getByRole("checkbox", { name: "Alle auswählen" });
const bar = (page: Page) => page.getByRole("group", { name: "Auswahl" });
const status = (page: Page) => page.getByTestId("node-table-status");

const expectFingerSized = async (target: Locator) => {
  const size = await target.boundingBox();
  expect(size?.height).toBeGreaterThanOrEqual(44);
  expect(size?.width).toBeGreaterThanOrEqual(44);
};

test.describe("selecting several rows", () => {
  test("selects with the keyboard, says how many, and moves them to the trash together", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Alpha", "Beta", "Gamma"]) await createFolder(page, name);
    await expect(bar(page)).toHaveCount(0);

    await box(page, "Alpha").focus();
    await page.keyboard.press("Space");
    await expect(box(page, "Alpha")).toBeChecked();
    await expect(status(page)).toHaveText("1 Eintrag ausgewählt");
    await expect(bar(page)).toContainText("1 ausgewählt");
    await expect(allBox(page)).toHaveJSProperty("indeterminate", true);

    // Ctrl+A in the list selects every row, Escape none again.
    await row(page, "Beta").getByRole("link", { name: "Beta" }).focus();
    await page.keyboard.press("ControlOrMeta+a");
    for (const name of ["Alpha", "Beta", "Gamma"]) await expect(box(page, name)).toBeChecked();
    await expect(allBox(page)).toBeChecked();
    await expect(status(page)).toHaveText("3 Einträge ausgewählt");
    await page.keyboard.press("Escape");
    await expect(allBox(page)).not.toBeChecked();
    await expect(bar(page)).toHaveCount(0);

    // Genauso mit dem Fokus auf einem Kästchen; aus der Leiste heraus geht er an das im Kopf.
    await box(page, "Beta").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(allBox(page)).toBeChecked();
    await bar(page).getByRole("button", { name: "Auswahl aufheben" }).focus();
    await page.keyboard.press("Enter");
    await expect(bar(page)).toHaveCount(0);
    await expect(allBox(page)).toBeFocused();

    await box(page, "Alpha").focus();
    await page.keyboard.press("Space");
    await box(page, "Gamma").focus();
    await page.keyboard.press("Space");
    await bar(page).getByRole("button", { name: "In den Papierkorb" }).focus();
    await page.keyboard.press("Enter");

    await expect(row(page, "Alpha")).toHaveCount(0);
    await expect(row(page, "Gamma")).toHaveCount(0);
    await expect(row(page, "Beta")).toBeVisible();
    await expect(status(page)).toHaveText("2 Einträge in den Papierkorb gelegt");
    // Die Leiste geht mit der Auswahl; die Tastatur geht in der Liste weiter.
    await expect(row(page, "Beta").getByRole("link", { name: "Beta" })).toBeFocused();

    // Nach dem letzten Eintrag steht der Fokus auf dem Hinweis, dass der Ordner leer ist.
    await box(page, "Beta").check();
    await bar(page).getByRole("button", { name: "In den Papierkorb" }).focus();
    await page.keyboard.press("Enter");
    await expect(status(page)).toHaveText("„Beta“ in den Papierkorb gelegt");
    await expect(page.getByTestId("node-table-empty")).toBeFocused();
  });

  test("selects a range with Shift and a click", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["a", "b", "c", "d", "e"]) await createFolder(page, name);

    await box(page, "b").click();
    await box(page, "d").click({ modifiers: ["Shift"] });
    for (const name of ["b", "c", "d"]) await expect(box(page, name)).toBeChecked();
    for (const name of ["a", "e"]) await expect(box(page, name)).not.toBeChecked();
    await expect(status(page)).toHaveText("3 Einträge ausgewählt");

    await allBox(page).click();
    for (const name of ["a", "b", "c", "d", "e"]) await expect(box(page, name)).toBeChecked();
    await allBox(page).click();
    await expect(bar(page)).toHaveCount(0);
  });

  test("moves several, names the one that failed and does the rest", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Ziel");
    await page.getByRole("link", { name: "Ziel", exact: true }).click();
    await createFolder(page, "Doppelt");
    await page.goBack();
    await createFolder(page, "Doppelt");
    await createFolder(page, "Neu");

    await box(page, "Doppelt").check();
    await box(page, "Neu").check();
    await bar(page).getByRole("button", { name: "Verschieben" }).click();
    const dialog = page.getByRole("dialog", { name: "2 Einträge verschieben" });
    await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
    await expect(dialog.getByTestId("move-target")).toHaveText("Ziel");
    await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(row(page, "Neu")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveText(
      /Nicht verschoben: „Doppelt“: In diesem Ordner gibt es schon etwas mit diesem Namen\./,
    );
    await expect(status(page)).toHaveText("„Neu“ nach „Ziel“ verschoben");
    // What failed stays selected, ready for another try.
    await expect(box(page, "Doppelt")).toBeChecked();
    await expect(bar(page).getByRole("button", { name: "Verschieben" })).toBeFocused();
  });

  test("says „vielleicht“ when the answer got lost, and goes on with the rest", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Eins");
    await createFolder(page, "Zwei");
    const id = await row(page, "Eins").getAttribute("data-id");
    await page.route(`**/api/nodes/${id}/trash`, (route) => route.abort());
    await allBox(page).check();
    await bar(page).getByRole("button", { name: "In den Papierkorb" }).click();
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText(
      "Keine Antwort vom Server, vielleicht schon im Papierkorb: „Eins“.",
    );
    await expect(page.getByRole("alert")).not.toContainText("Nicht in den Papierkorb");
  });

  test("keeps the bar locked while a move that was closed still runs", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Eins", "Zwei"]) await createFolder(page, name);
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const trashed: string[] = [];
    page.on("request", (request) => request.url().endsWith("/trash") && trashed.push(request.url()));
    const release = await hold(page, `**/api/nodes/${await row(page, "Eins").getAttribute("data-id")}`);
    await bar(page).getByRole("button", { name: "Verschieben" }).click();
    const dialog = page.getByRole("dialog", { name: "2 Einträge verschieben" });
    await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
    await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
    await dialog.getByRole("button", { name: "Abbrechen" }).click();

    const trash = bar(page).getByRole("button", { name: "In den Papierkorb" });
    await expect(trash).toHaveAttribute("aria-disabled", "true");
    await expect(bar(page)).toContainText("0 von 2");
    await trash.click({ force: true });
    await release();
    await expect(status(page)).toHaveText("2 Einträge nach „Ziel“ verschoben");
    expect(trashed).toEqual([]);
  });

  test("the bar moves no row, stays in view and hides no focus", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["a", "b", "c", "d", "e", "f"]) await createFolder(page, name);
    const top = async () => (await row(page, "b").boundingBox())?.y;
    const before = await top();
    await box(page, "b").check();
    expect(await top()).toBe(before);

    await page.setViewportSize({ width: 1280, height: 400 });
    await box(page, "f").scrollIntoViewIfNeeded();
    await expect(bar(page)).toBeInViewport({ ratio: 1 });

    // Die Köpfe liegen dann darunter: Wer dort stand, steht nun auf dem Kästchen für alle.
    await page.keyboard.press("Escape");
    await page.getByRole("columnheader", { name: "Name" }).getByRole("button").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(allBox(page)).toBeFocused();
    await expect(allBox(page)).toBeChecked();
  });

  test("downloads the selected files one by one and says it leaves the folder out", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await upload(page, umsatzXlsx, "umsatz.xlsx");
    await createFolder(page, "Ablage");

    const names: string[] = [];
    page.on("download", (download) => names.push(download.suggestedFilename()));
    await allBox(page).check();
    await bar(page).getByRole("button", { name: "Herunterladen" }).click();
    await expect.poll(() => names.sort()).toEqual(["hello.docx", "umsatz.xlsx"]);
    await expect(status(page)).toHaveText("2 Dateien heruntergeladen");
    await expect(page.getByRole("alert")).toContainText(
      "Nicht heruntergeladen: „Ablage“: Ordner lassen sich nicht herunterladen.",
    );
  });

  test("the bar keeps to WCAG 2.2 AA in light and dark", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");
    await createFolder(page, "Ablage");
    await box(page, "hello.docx").check();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        violations.map(({ id }) => id),
        scheme,
      ).toEqual([]);
    }
  });
});

test.describe("the menu of a row at the pointer", () => {
  test("opens with a right click and with Shift+F10, with the entries of the row's menu", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");

    await row(page, "hello.docx").click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Aktionen für hello.docx" });
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Herunterladen",
      "Kopie erstellen",
      "Umbenennen",
      "Verschieben",
      "Versionen",
      "In den Papierkorb",
    ]);
    await menu.getByRole("menuitem", { name: "Kopie erstellen" }).click();
    await expect(row(page, "hello (Kopie).docx")).toBeVisible();

    const link = row(page, "hello.docx").getByRole("link", { name: "hello.docx" });
    await link.focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu.getByRole("menuitem", { name: "Herunterladen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(link).toBeFocused();

    // Ein Dialog der Zeile liegt in ihr, hat aber sein eigenes Menü: das des Browsers.
    await page.keyboard.press("Shift+F10");
    await menu.getByRole("menuitem", { name: "Umbenennen" }).click();
    const field = page.getByRole("dialog").getByLabel("Neuer Name");
    await field.click({ button: "right" });
    await field.press("Shift+F10");
    await field.press("ControlOrMeta+a");
    await expect(menu).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
    await expect(link).toBeFocused();
  });

  test("the trash has neither boxes nor a menu at the pointer", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Weg");
    await box(page, "Weg").check();
    await bar(page).getByRole("button", { name: "In den Papierkorb" }).click();
    await expect(row(page, "Weg")).toHaveCount(0);
    await page.goto("/trash");
    await row(page, "Weg").click({ button: "right" });
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  });
});

test("a row without a menu keeps the browser's own", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Nur lesen");
  // Ein Ordner, den jemand nur zum Ansehen freigibt, hat keine Aktionen.
  await page.route("**/api/nodes?parent=*", async (route) => {
    const response = await route.fetch();
    const listing = await response.json();
    for (const child of listing.children) child.role = "view";
    await route.fulfill({ response, json: listing });
  });
  await page.reload();
  await expect(rowMenuButton(page, "Nur lesen")).toHaveCount(0);
  const isPrevented = await row(page, "Nur lesen").evaluate(
    (element) => !element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
  );
  expect(isPrevented).toBe(false);
});

test.describe("dragging rows", () => {
  test("moves the selection onto a folder and back onto the path", async ({ page }, testInfo) => {
    const own = await openOwnFolder(page, testInfo);
    await createFolder(page, "Ziel");
    await createFolder(page, "Eins");
    await createFolder(page, "Zwei");

    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    await row(page, "Eins").dragTo(row(page, "Ziel"));
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(status(page)).toHaveText("2 Einträge nach „Ziel“ verschoben");

    await page.getByRole("link", { name: "Ziel", exact: true }).click();
    await expect(row(page, "Eins")).toBeVisible();
    // A row that is not selected goes alone.
    await row(page, "Eins").dragTo(
      page.getByRole("navigation", { name: "Pfad" }).getByRole("link", { name: own }),
    );
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei")).toBeVisible();
  });

  test("a folder one may not add to refuses the drop where it is seen", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Nur lesen");
    await createFolder(page, "Wandert");
    // A folder in the list one may only look at (a share inside a share); the server would refuse too.
    await page.route("**/api/nodes?parent=*", async (route) => {
      const response = await route.fetch();
      const listing = await response.json();
      for (const child of listing.children) if (child.name === "Nur lesen") child.role = "view";
      await route.fulfill({ response, json: listing });
    });
    await page.reload();
    await expect(row(page, "Nur lesen")).toBeVisible();

    const moves: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH") moves.push(request.url());
    });
    await row(page, "Wandert").hover();
    await page.mouse.down();
    const target = await row(page, "Nur lesen").boundingBox();
    if (!target) throw new Error("No row.");
    await page.mouse.move(target.x + 40, target.y + target.height / 2, { steps: 8 });
    await expect(row(page, "Nur lesen")).toHaveAttribute("data-drop", "refused");
    await page.mouse.up();
    await expect(row(page, "Wandert")).toBeVisible();
    expect(moves).toEqual([]);
    await expect(row(page, "Nur lesen")).not.toHaveAttribute("data-drop");
  });
});

test.describe("on a phone (360 px)", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("selects with a long press or the boxes, each a finger's size, and drags nothing", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Eins");
    await createFolder(page, "Zwei");

    await expectFingerSized(box(page, "Eins").locator(".."));
    await expectFingerSized(allBox(page).locator(".."));
    await expect(row(page, "Eins")).not.toHaveAttribute("draggable", "true");

    // A long press on the row selects it instead of opening it or a menu.
    const name = row(page, "Zwei").getByRole("link", { name: "Zwei" });
    const at = await name.boundingBox();
    if (!at) throw new Error("No row.");
    const point = { x: at.x + 5, y: at.y + at.height / 2 };
    const touch = (type: string) =>
      name.dispatchEvent(type, { pointerType: "touch", isPrimary: true, clientX: point.x, clientY: point.y });
    await touch("pointerdown");
    await page.waitForTimeout(700);
    await touch("pointerup");
    await name.dispatchEvent("click");
    await expect(box(page, "Zwei")).toBeChecked();
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Zwei");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await box(page, "Eins").tap();
    await expect(bar(page)).toContainText("2 ausgewählt");
    for (const action of ["Verschieben", "In den Papierkorb", "Auswahl aufheben"])
      await expectFingerSized(bar(page).getByRole("button", { name: action }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    // Alle Knöpfe der Leiste stehen in einer Zeile.
    const tops = await bar(page)
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);

    // Lange auf einem Eintrag des Menüs: Der gilt, die Zeile dahinter nicht.
    await bar(page).getByRole("button", { name: "Auswahl aufheben" }).tap();
    await rowMenuButton(page, "Zwei").tap();
    const entry = page.getByRole("menuitem", { name: "In den Papierkorb" });
    await entry.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
    await page.waitForTimeout(700);
    await entry.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true });
    await entry.dispatchEvent("click");
    await expect(row(page, "Zwei")).toHaveCount(0);
  });
});
