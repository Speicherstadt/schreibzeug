import { expect, type Page, test } from "@playwright/test";
import { createFolder, hold, openOwnFolder, row, rowAction } from "./app";

/**
 * Was ausgewählt oder gezogen wird, ist das, was die Person sieht: auch während etwas läuft und wenn die Liste
 * sich dabei ändert.
 */

const box = (page: Page, name: string) =>
  row(page, name).getByRole("checkbox", { name: `${name} auswählen` });
const bar = (page: Page) => page.getByRole("group", { name: "Auswahl" });
const status = (page: Page) => page.getByTestId("node-table-status");
const trashButton = (page: Page) => bar(page).getByRole("button", { name: "In den Papierkorb" });

const idOf = async (page: Page, name: string): Promise<string> => {
  const id = await row(page, name).getAttribute("data-id");
  if (!id) throw new Error(`No row ${name}.`);
  return id;
};

/** Every request from here on that changes a node, as "PATCH /api/nodes/<id>". */
const changesOf = (page: Page): string[] => {
  const changes: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== "GET" && pathname.startsWith("/api/nodes/"))
      changes.push(`${request.method()} ${pathname}`);
  });
  return changes;
};

/** As another window of the same person would, which this page only notices when its list reloads. */
const elsewhere = async (page: Page, path: string, method: "POST" | "PATCH", data?: object) => {
  const response = await page.request.fetch(`/api/nodes/${path}`, {
    method,
    headers: { origin: new URL(page.url()).origin },
    ...(data ? { data } : {}),
  });
  expect(response.ok(), await response.text()).toBe(true);
};

/** An upload on its way; once it is released, the list reloads, as it does at any time without anyone's doing. */
const holdUpload = async (page: Page) => {
  const release = await hold(page, "**/api/files");
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name: "unterwegs.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  return async () => {
    await release();
    await expect(row(page, "unterwegs.txt")).toBeVisible();
  };
};

const pickUp = async (page: Page, name: string) => {
  await row(page, name).hover();
  await page.mouse.down();
  const at = await row(page, name).boundingBox();
  if (!at) throw new Error(`No row ${name}.`);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 8, { steps: 4 });
  await expect(row(page, name)).toHaveClass(/opacity-60/);
};

const dropOn = async (page: Page, name: string) => {
  const at = await row(page, name).boundingBox();
  if (!at) throw new Error(`No row ${name}.`);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 6 });
  await expect(row(page, name)).toHaveAttribute("data-drop", "ready");
  await page.mouse.up();
};

const moveToTarget = async (page: Page) => {
  await bar(page).getByRole("button", { name: "Verschieben" }).click();
  const dialog = page.getByRole("dialog", { name: "2 Einträge verschieben" });
  await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
  await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
};

test.describe("while something runs with the selected rows", () => {
  const select = async (page: Page) => {
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
  };

  test("nothing else starts with them, also after clearing the selection or coming back", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Eins", "Zwei"]) await createFolder(page, name);
    await select(page);
    const release = await hold(page, `**/api/nodes/${await idOf(page, "Eins")}`);
    const changes = changesOf(page);
    await moveToTarget(page);

    await bar(page).getByRole("button", { name: "Auswahl aufheben" }).click();
    await select(page);
    await expect(bar(page)).toContainText("0 von 2");
    await trashButton(page).click({ force: true });

    await page.getByRole("link", { name: "Ziel", exact: true }).click();
    await expect(page.getByTestId("node-table-empty")).toBeVisible();
    await page.goBack();
    await select(page);
    await expect(trashButton(page)).toHaveAttribute("aria-disabled", "true");
    await trashButton(page).click({ force: true });

    await release();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei")).toHaveCount(0);
    expect(changes.filter((change) => change.endsWith("/trash"))).toEqual([]);
  });

  test("dragging them locks the bar too, and they cannot be dragged again", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Anders", "Eins", "Zwei"]) await createFolder(page, name);
    await select(page);
    const release = await hold(page, `**/api/nodes/${await idOf(page, "Eins")}`);
    const changes = changesOf(page);
    await row(page, "Eins").dragTo(row(page, "Ziel"));

    await trashButton(page).click({ force: true });
    await row(page, "Zwei").dragTo(row(page, "Anders"));
    await release();
    await expect(status(page)).toHaveText("2 Einträge nach „Ziel“ verschoben");
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(changes).toHaveLength(2);
  });
});

test.describe("when the list changes meanwhile", () => {
  test("a row that left and comes back is not selected", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Eins", "Zwei"]) await createFolder(page, name);
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const id = await idOf(page, "Eins");
    await rowAction(page, "Eins", "In den Papierkorb");
    await expect(bar(page)).toContainText("1 ausgewählt");

    await elsewhere(page, `${id}/restore`, "POST");
    await createFolder(page, "Drei");
    await expect(row(page, "Eins")).toBeVisible();
    await expect(box(page, "Eins")).not.toBeChecked();
    await expect(box(page, "Zwei")).toBeChecked();
    await expect(bar(page)).toContainText("1 ausgewählt");
  });

  test("what was dragged when the row in hand left does not go along with a file dropped later", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Eins", "Zwei"]) await createFolder(page, name);
    const id = await idOf(page, "Eins");
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const arrive = await holdUpload(page);
    await pickUp(page, "Eins");
    await elsewhere(page, `${id}/trash`, "POST");
    await arrive();
    await expect(row(page, "Eins")).toHaveCount(0);
    await page.mouse.up();
    await elsewhere(page, `${id}/restore`, "POST");

    const changes = changesOf(page);
    await row(page, "Ziel").evaluate((target) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["x"], "vom-rechner.txt", { type: "text/plain" }));
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(row(page, "vom-rechner.txt")).toBeVisible();
    expect(changes).toEqual([]);
    await expect(row(page, "Eins")).toBeVisible();
    await expect(row(page, "Zwei")).toBeVisible();
  });

  test("only the rows still in the list go where the selection is dropped", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Anders", "Eins", "Zwei"]) await createFolder(page, name);
    const zwei = await idOf(page, "Zwei");
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const arrive = await holdUpload(page);
    await pickUp(page, "Eins");
    await elsewhere(page, zwei, "PATCH", { parentId: await idOf(page, "Anders") });
    await arrive();
    await expect(row(page, "Zwei")).toHaveCount(0);

    const changes = changesOf(page);
    await dropOn(page, "Ziel");
    await expect(status(page)).toHaveText("„Eins“ nach „Ziel“ verschoben");
    expect(changes.filter((change) => change.endsWith(zwei))).toEqual([]);
  });

  test("the rest of the selection still goes when the row in hand leaves", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Ziel", "Eins", "Zwei"]) await createFolder(page, name);
    const eins = await idOf(page, "Eins");
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const arrive = await holdUpload(page);
    await pickUp(page, "Eins");
    await elsewhere(page, `${eins}/trash`, "POST");
    await arrive();
    await expect(row(page, "Eins")).toHaveCount(0);
    await dropOn(page, "Ziel");
    await expect(status(page)).toHaveText("„Zwei“ nach „Ziel“ verschoben");
  });

  test("dragging is over after letting go, also when the row in hand left", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    for (const name of ["Eins", "Zwei"]) await createFolder(page, name);
    const eins = await idOf(page, "Eins");
    await box(page, "Eins").check();
    await box(page, "Zwei").check();
    const arrive = await holdUpload(page);
    await pickUp(page, "Eins");
    await elsewhere(page, `${eins}/trash`, "POST");
    await arrive();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei")).toHaveClass(/opacity-60/);
    await page.mouse.move(600, 850);
    await page.mouse.up();
    await page.mouse.move(620, 840, { steps: 3 });
    await expect(row(page, "Zwei")).not.toHaveClass(/opacity-60/);
  });
});

test("dragged rows go in the order on the screen, and so does the focus", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  for (const name of ["Ziel", "A", "B", "C", "D", "E"]) await createFolder(page, name);
  const head = page.getByRole("columnheader", { name: "Name" });
  await head.getByRole("button").click();
  await expect(head).toHaveAttribute("aria-sort", "descending");
  const ids = [await idOf(page, "D"), await idOf(page, "B")];
  await box(page, "D").check();
  await box(page, "B").check();
  const changes = changesOf(page);
  await row(page, "B").dragTo(row(page, "Ziel"));
  await expect(row(page, "B")).toHaveCount(0);
  expect(changes).toEqual(ids.map((id) => `PATCH /api/nodes/${id}`));
  await expect(row(page, "A").getByRole("link", { name: "A", exact: true })).toBeFocused();
});

test("a selected folder is no target for the selection", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  for (const name of ["Ziel", "Eins"]) await createFolder(page, name);
  await box(page, "Ziel").check();
  await box(page, "Eins").check();
  const changes = changesOf(page);
  await row(page, "Eins").dragTo(row(page, "Ziel"));
  await expect(row(page, "Eins")).not.toHaveClass(/opacity-60/);
  await expect(row(page, "Eins")).toBeVisible();
  expect(changes).toEqual([]);
});

test("the number and every icon of the bar have room, however wide the window", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  for (const name of ["Eins", "Zwei"]) await createFolder(page, name);
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name: "notiz.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(row(page, "notiz.txt")).toBeVisible();
  await page.getByRole("checkbox", { name: "Alle auswählen" }).check();
  for (const width of [320, 360, 640, 768, 820, 1024, 1072, 1100, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const room = await bar(page).evaluate((group) => {
      const count = group.querySelector("span");
      const text = document.createRange();
      if (count) text.selectNodeContents(count);
      const first = group.querySelector("button")?.getBoundingClientRect();
      return {
        overlap: Math.max(0, text.getBoundingClientRect().right - (first?.left ?? 0)),
        icons: [...group.querySelectorAll("svg")].map((icon) => icon.getBoundingClientRect().width),
        lines: new Set(
          [...group.querySelectorAll("button")].map((button) => button.getBoundingClientRect().top),
        ).size,
      };
    });
    expect(room, `${width} px`).toEqual({ overlap: 0, icons: [15, 15, 15, 15], lines: 1 });
  }
});
