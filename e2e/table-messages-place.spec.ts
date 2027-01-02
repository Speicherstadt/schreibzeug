import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { credentialsFor, row, rowAction, signUp } from "./app";

/** Meldungen über den Dateilisten nehmen keinen Platz: Keine Zeile rutscht, wenn eine kommt oder geht (#348). */

const SIZES = [
  { width: 360, height: 740 },
  { width: 1280, height: 720 },
];

/** Legt Ordner über die API an, für den Papierkorb gleich hinein, und öffnet die Liste. */
const openList = async (page: Page, testInfo: TestInfo, count: number, inTrash = false) => {
  await signUp(page, credentialsFor(testInfo));
  const names = Array.from({ length: count }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
  for (const name of names) {
    const made = await page.request.post("/api/folders", { data: { parentId: null, name } });
    const { id } = (await made.json()) as { id: string };
    if (inTrash) expect((await page.request.post(`/api/nodes/${id}/trash`)).ok()).toBe(true);
  }
  await page.goto(inTrash ? "/trash" : "/");
  await expect(row(page, names[0] ?? "")).toBeVisible();
  return names;
};

const fails = (page: Page, url: string) =>
  page.route(url, (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );

const boxOf = async (element: Locator) => {
  const box = await element.boundingBox();
  if (!box) throw new Error("Not on the page");
  return box;
};
const top = async (page: Page, name: string) => (await boxOf(row(page, name))).y;

const overlap = async (one: Locator, other: Locator) => {
  const [a, b] = [await boxOf(one), await boxOf(other)];
  return a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1 && a.x < b.x + b.width && b.x < a.x + a.width;
};

const status = (page: Page) => page.getByTestId("node-table-status");

for (const size of SIZES) {
  test(`a failure that comes and goes moves no row (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 3, true);
    await fails(page, "**/api/nodes/*/restore");
    const before = await top(page, "Ordner 01");
    await page.getByRole("button", { name: "Ordner 03 wiederherstellen" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toBeInViewport({ ratio: 1 });
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
    // Die erste Zeile hat noch den Fokus und liegt frei, obwohl die Liste nicht weiter nach unten kann.
    expect(await overlap(alert, row(page, "Ordner 03"))).toBe(false);
    await alert.getByRole("button", { name: "Schließen" }).click();
    await expect(alert).toHaveCount(0);
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
  });

  test(`a confirmation that comes and goes moves no row (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 2);
    const before = await top(page, "Ordner 01");
    await rowAction(page, "Ordner 02", "In den Papierkorb");
    await expect(status(page)).toContainText("Ordner 02");
    await expect(row(page, "Ordner 02")).toHaveCount(0);
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
    await expect(status(page)).toBeEmpty({ timeout: 10_000 });
    expect(await top(page, "Ordner 01")).toBeCloseTo(before, 0);
  });

  test(`far down a long list a confirmation is in view (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 30);
    await rowAction(page, "Ordner 30", "In den Papierkorb");
    await expect(status(page)).toContainText("Ordner 30");
    await expect(status(page)).toBeInViewport({ ratio: 1, timeout: 3_000 });
    expect(await overlap(status(page), row(page, "Ordner 29"))).toBe(false);
  });

  test(`a failure covers no button above the list that has the focus (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 2);
    await fails(page, "**/api/nodes/*/trash");
    await rowAction(page, "Ordner 01", "In den Papierkorb");
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    for (const name of ["Neuer Ordner", "Neu", "Hochladen"]) {
      const button = page.getByRole("main").getByRole("button", { name, exact: true });
      await button.focus();
      expect(await overlap(alert, button), name).toBe(false);
    }
  });

  test(`a menu that is open lies above a failure (${size.width} px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 12);
    await fails(page, "**/api/nodes/*/trash");
    await rowAction(page, "Ordner 12", "In den Papierkorb");
    await expect(page.getByRole("alert")).toBeVisible();
    await row(page, "Ordner 01").getByRole("button").last().click();
    for (const item of await page.getByRole("menuitem").all()) await item.click({ trial: true });
  });
}

/** Geht so weit zurück oder vor; was dabei den Fokus bekam und ganz oder zum Teil unter der Meldung lag. */
const coveredBy = async (page: Page, key: string, steps: number) => {
  const covered: string[] = [];
  for (let step = 0; step < steps; step += 1) {
    await page.keyboard.press(key);
    const found = await page.evaluate(() => {
      const [focused, alert] = [document.activeElement, document.querySelector('main [role="alert"]')];
      if (!focused?.matches("main :is(a, button, input)") || !alert || alert.contains(focused)) return null;
      const [a, b] = [focused.getBoundingClientRect(), alert.getBoundingClientRect()];
      const isCovered = a.top < b.bottom - 1 && b.top < a.bottom - 1 && a.left < b.right && b.left < a.right;
      return isCovered ? (focused.getAttribute("aria-label") ?? focused.textContent) : null;
    });
    if (found) covered.push(found);
  }
  return covered;
};

test("at 400 % zoom nothing that has the focus lies under a failure, up to the top of the page", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await openList(page, testInfo, 3);
  // Ein langer Grund: Mit einem kurzen reicht die Meldung nicht bis an die Liste.
  await page.route("**/api/nodes/*/trash", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört. ".repeat(20) } } }),
  );
  await rowAction(page, "Ordner 02", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await row(page, "Ordner 02").getByRole("button").last().focus();
  expect(await coveredBy(page, "Shift+Tab", 18)).toEqual([]);
  expect(await coveredBy(page, "Tab", 18)).toEqual([]);
});

test("a failure stays at the top when the phone is turned", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await openList(page, testInfo, 3);
  await fails(page, "**/api/nodes/*/trash");
  await rowAction(page, "Ordner 01", "In den Papierkorb");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  for (const name of ["Neuer Ordner", "Neu", "Hochladen"])
    await expect
      .poll(() => overlap(alert, page.getByRole("main").getByRole("button", { name, exact: true })), name)
      .toBe(false);
});

const choose = async (page: Page, names: string[]) => {
  for (const name of names) await page.getByRole("checkbox", { name: `${name} auswählen` }).check();
};

test("the bar of the selection stays while a confirmation comes, below it", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openList(page, testInfo, 30);
  await choose(page, ["Ordner 20", "Ordner 22"]);
  await row(page, "Ordner 30").scrollIntoViewIfNeeded();
  await rowAction(page, "Ordner 24", "In den Papierkorb");
  await expect(status(page)).toContainText("Ordner 24");
  const move = page.getByRole("button", { name: "Verschieben", exact: true });
  await expect(move).toBeInViewport({ ratio: 1 });
  expect(await overlap(status(page), move)).toBe(false);
});

test("a failure can be closed while the search field has the focus and entries are chosen", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openList(page, testInfo, 4);
  await choose(page, ["Ordner 01", "Ordner 02"]);
  await fails(page, "**/api/nodes/*/trash");
  await rowAction(page, "Ordner 03", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.getByRole("button", { name: "Schließen" }).click({ timeout: 3_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a click where a confirmation covers the search field reaches the field", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openList(page, testInfo, 2);
  await rowAction(page, "Ordner 01", "In den Papierkorb");
  await expect(status(page)).toContainText("Ordner 01");
  const { x, y } = await boxOf(status(page));
  await page.mouse.click(x + 40, y + 20);
  await expect(page.getByRole("searchbox")).toBeFocused();
  expect(await overlap(status(page), page.getByRole("searchbox"))).toBe(false);
});

/** Stellt die Zeile an diese Stelle unter dem oberen Rand des Bereichs, der scrollt. */
const putAt = (page: Page, name: string, below: number) =>
  row(page, name).evaluate((element, distance) => {
    const main = element.closest("main");
    main?.scrollBy(0, element.getBoundingClientRect().top - main.getBoundingClientRect().top - distance);
  }, below);

/** Wie von Hand: `click()` rückte die Zeile vorher selbst ins Bild, mit ihrem Abstand nach oben. */
const clickThere = async (page: Page, target: Locator) => {
  const { x, y, width, height } = await boxOf(target);
  await page.mouse.click(x + width / 2, y + height / 2);
};

for (const size of SIZES)
  for (const below of [5, 40])
    test(`in a list that is scrolled a second click hits the same row (${size.width} px, ${below} px down)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size);
      await openList(page, testInfo, 30, true);
      await fails(page, "**/api/nodes/*/restore");
      await putAt(page, "Ordner 15", below);
      const before = await top(page, "Ordner 15");
      await clickThere(page, page.getByRole("button", { name: "Ordner 15 wiederherstellen" }));
      await expect(page.getByRole("alert")).toBeVisible();
      await page.waitForTimeout(300);
      expect(await top(page, "Ordner 15")).toBeCloseTo(before, 0);
    });

for (const size of SIZES) {
  test(`in a list that is scrolled the next row takes the place of one restored with the mouse (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 30, true);
    await putAt(page, "Ordner 20", 40);
    const before = await top(page, "Ordner 20");
    await clickThere(page, page.getByRole("button", { name: "Ordner 20 wiederherstellen" }));
    await expect(row(page, "Ordner 20")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ordner 19 wiederherstellen" })).toBeFocused();
    await page.waitForTimeout(300);
    expect(await top(page, "Ordner 19")).toBeCloseTo(before, 0);
  });

  test(`in a list that is scrolled a failure from the menu of a row moves no row (${size.width} px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(size);
    await openList(page, testInfo, 30);
    await fails(page, "**/api/nodes/*/trash");
    await putAt(page, "Ordner 15", 40);
    const before = await top(page, "Ordner 15");
    await clickThere(page, row(page, "Ordner 15").getByRole("button").last());
    await clickThere(page, page.getByRole("menuitem", { name: "In den Papierkorb" }));
    await expect(page.getByRole("alert")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await top(page, "Ordner 15")).toBeCloseTo(before, 0);
  });
}

test("the name of the folder that several were moved to is cut when it is long", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openList(page, testInfo, 2);
  const name = `Ablage ${"sehr lang ".repeat(18)}Ende`;
  expect((await page.request.post("/api/folders", { data: { parentId: null, name } })).ok()).toBe(true);
  await page.reload();
  await choose(page, ["Ordner 01", "Ordner 02"]);
  await page.getByRole("button", { name: "Verschieben", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(name).first().click();
  await dialog
    .getByRole("button", { name: /verschieben/i })
    .last()
    .click();
  await expect(status(page)).toContainText("2 Einträge nach „Ablage");
  await expect(status(page)).toContainText("…");
  await expect(status(page)).not.toContainText(name);
});

test("a confirmation about one entry cuts a long name", async ({ page }, testInfo) => {
  await openList(page, testInfo, 1);
  const name = `Bericht ${"sehr lang ".repeat(18)}Ende`;
  const made = await page.request.post("/api/folders", { data: { parentId: null, name } });
  expect(made.ok()).toBe(true);
  await page.reload();
  await rowAction(page, name, "In den Papierkorb");
  await expect(status(page)).toHaveText(/^„Bericht .{5,20}….{3,12}Ende“ in den Papierkorb gelegt$/);
  await page.goto("/trash");
  await page.getByRole("button", { name: `${name} wiederherstellen` }).click();
  await expect(status(page)).toHaveText(/^„Bericht .{5,20}….{3,12}Ende“ wiederhergestellt$/);
});

test("with the keyboard the row with the focus comes out from under a failure", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openList(page, testInfo, 30, true);
  await fails(page, "**/api/nodes/*/restore");
  const button = page.getByRole("button", { name: "Ordner 15 wiederherstellen" });
  await button.focus();
  await putAt(page, "Ordner 15", 5);
  await page.keyboard.press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect.poll(() => overlap(alert, button)).toBe(false);
});

test("with large text on a phone a failure leaves room for the focus, also with a confirmation and a selection", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openList(page, testInfo, 14);
  await page.addStyleTag({ content: "html { font-size: 32px !important }" });
  await choose(page, ["Ordner 03"]);
  await rowAction(page, "Ordner 02", "In den Papierkorb");
  await expect(status(page)).toContainText("Ordner 02");
  await page.route("**/api/nodes/*/trash", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört. ".repeat(8) } } }),
  );
  await rowAction(page, "Ordner 04", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await row(page, "Ordner 12").getByRole("button").last().focus();
  await page.keyboard.press("Shift+Tab");
  // Die Bestätigung ist noch da, zu hören und nicht zu sehen.
  await expect(status(page)).toContainText("Ordner 02");
  const isFree = await page.evaluate(() => {
    const focused = document.activeElement;
    const box = focused?.getBoundingClientRect();
    if (!focused?.matches("tr button") || !box) return false;
    return focused.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(isFree).toBe(true);
});

for (const { how, font, width } of [
  { how: "mouse", font: 16, width: 320 },
  { how: "keyboard", font: 32, width: 360 },
])
  test(`on a narrow page the bar of the selection stays in view when its own action fails (${how}, ${font} px text)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 740 });
    await openList(page, testInfo, 30);
    await page.addStyleTag({ content: `html { font-size: ${font}px !important }` });
    await fails(page, "**/api/nodes/*/trash");
    await choose(page, ["Ordner 20"]);
    await putAt(page, "Ordner 20", 300);
    const trash = page
      .getByRole("group", { name: "Auswahl" })
      .getByRole("button", { name: "In den Papierkorb" });
    if (how === "mouse") await clickThere(page, trash);
    else await trash.press("Enter");
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(trash).toBeFocused();
    await expect(trash).toBeInViewport({ ratio: 1 });
    expect(await overlap(alert, trash)).toBe(false);
  });

test("a failure stays where it is when the confirmation above it goes and its button has the focus", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openList(page, testInfo, 4);
  await rowAction(page, "Ordner 01", "In den Papierkorb");
  await expect(status(page)).toContainText("Ordner 01");
  await fails(page, "**/api/nodes/*/trash");
  await rowAction(page, "Ordner 02", "In den Papierkorb");
  const alert = page.getByRole("alert");
  await alert.getByRole("button", { name: "Schließen" }).focus();
  await expect(status(page)).toContainText("Ordner 01");
  const start = (await boxOf(status(page))).y;
  await expect(status(page)).toBeEmpty({ timeout: 10_000 });
  // Sie rückt nur an die Stelle der Bestätigung, nicht hinunter zur Liste.
  expect((await boxOf(alert)).y).toBeCloseTo(start, 0);
});

test("a failure that made way for the search field stays at the top while the list scrolls", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openList(page, testInfo, 30);
  await fails(page, "**/api/nodes/*/trash");
  await rowAction(page, "Ordner 01", "In den Papierkorb");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await page.keyboard.press("/");
  await page.getByRole("main").evaluate((main) => main.scrollTo(0, 600));
  const main = await boxOf(page.getByRole("main"));
  await expect.poll(async () => (await boxOf(alert)).y - main.y).toBeCloseTo(8, 0);
});

test("the button to empty the trash stays free when that fails", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openList(page, testInfo, 12, true);
  await page.route("**/api/trash", (route) =>
    route.request().method() === "DELETE"
      ? route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } })
      : route.continue(),
  );
  const empty = page.getByRole("main").getByRole("button", { name: "Papierkorb leeren" });
  await empty.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /leeren|löschen/i })
    .click();
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await page.waitForTimeout(300);
  // Zwei Zeilen Text reichen gerade bis an seinen Rand.
  const [over, button] = [await boxOf(alert), await boxOf(empty)];
  expect(over.y + over.height - button.y).toBeLessThan(button.height / 10);
});

/** Hält die Antwort zurück, bis der Test sie freigibt; sie lehnt dann ab. */
const refusesLate = async (page: Page, url: string) => {
  const held = Promise.withResolvers<void>();
  await page.route(url, async (route) => {
    await held.promise;
    await route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  return held.resolve;
};

for (const key of ["Escape", "Enter", "Space"])
  test(`an open menu stays where it is when a failure comes, and its button is free after ${key}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openList(page, testInfo, 30);
    const answer = await refusesLate(page, "**/api/nodes/*/trash");
    await rowAction(page, "Ordner 10", "In den Papierkorb");
    const button = row(page, "Ordner 15").getByRole("button").last();
    await putAt(page, "Ordner 15", 5);
    await clickThere(page, button);
    await expect(page.getByRole("menu")).toBeVisible();
    await putAt(page, "Ordner 15", 5);
    const before = await top(page, "Ordner 15");
    answer();
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(page.getByRole("menu")).toBeVisible();
    expect(await top(page, "Ordner 15")).toBeCloseTo(before, 0);
    await page.keyboard.press(key);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect.poll(() => overlap(alert, button)).toBe(false);
  });

test("who has scrolled on before a failure comes stays there", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openList(page, testInfo, 30, true);
  const answer = await refusesLate(page, "**/api/nodes/*/restore");
  const button = page.getByRole("button", { name: "Ordner 15 wiederherstellen" });
  await button.focus();
  await page.keyboard.press("Enter");
  await putAt(page, "Ordner 15", 250);
  const before = await top(page, "Ordner 15");
  answer();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.waitForTimeout(300);
  expect(await top(page, "Ordner 15")).toBeCloseTo(before, 0);
});
