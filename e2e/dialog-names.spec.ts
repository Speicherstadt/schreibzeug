import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  row,
  rowAction,
  signIn,
  signUp,
  upload,
} from "./app";
import { E2E_ARCHIVE_NAME } from "./archive";
import { callTool, writeToken } from "./mcp";
import { test } from "./test";

/** Lange Namen ohne Leerstelle in Dialogen, und die Zeilen im Dialog „Versionen“ (#388, ui/dialog.tsx). */

const LONG = `${"Rahmenvertrag_Wartung_".repeat(9)}.docx`;

/** Eine Datei mit drei Versionen (oder `count`): Nummer 1 wird behalten, die letzte ist die aktuelle. */
const uploadVersions = async (page: Page, testInfo: TestInfo, name: string, count = 3) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  const renamed = await page.request.patch(`/api/nodes/${id}`, { data: { name } });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  for (let version = 2; version <= count; version += 1) {
    const data = await readFile("test-files/hello.docx");
    expect((await page.request.put(`/api/files/${id}/content`, { data })).ok()).toBe(true);
  }
  await page.reload();
};

/** Wie weit der Dialog oder eine Liste darin breiter ist als ihr Platz. */
const overflow = (dialog: Locator) =>
  dialog.evaluate((element) =>
    Math.max(
      ...[element, ...element.querySelectorAll("ol, ul")].map((box) => box.scrollWidth - box.clientWidth),
    ),
  );

/** Wörter, die mitten in sich umbrechen: ihre Buchstaben stehen in mehr als einer Zeile. */
const splitWords = (dialog: Locator) =>
  dialog.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const split: string[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      for (const word of text.data.matchAll(/[\p{L}\p{N}]+/gu)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1)
          split.push(word[0]);
      }
    }
    return split;
  });

for (const width of [360, 320])
  test(`no dialog of the file list scrolls sideways for a long name (${width} px)`, async ({
    page,
  }, testInfo) => {
    await uploadVersions(page, testInfo, LONG);
    await page.setViewportSize({ width, height: 740 });
    for (const action of ["Umbenennen", "Verschieben", "Versionen"]) {
      await rowAction(page, LONG, action);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading")).toBeVisible();
      if (action === "Versionen") await expect(page.locator('[data-version="1"]')).toBeVisible();
      expect.soft(await overflow(dialog), action).toBe(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

for (const width of [360, 320])
  test(`in the list of versions no text runs under a button (${width} px)`, async ({ page }, testInfo) => {
    await uploadVersions(page, testInfo, "hello.docx");
    await page.setViewportSize({ width, height: 740 });
    await rowAction(page, "hello.docx", "Versionen");
    await page.getByRole("button", { name: "Version 1 behalten" }).click();
    await expect(page.locator('[data-version="1"]')).toContainText("behalten");
    for (const number of [1, 2, 3]) {
      const covered = await page.locator(`[data-version="${number}"]`).evaluate((item) => {
        const controls = [...item.querySelectorAll("a, button")].map((each) => each.getBoundingClientRect());
        const texts = [...item.querySelectorAll(":scope > span span")].filter(
          (text) => !text.children.length,
        );
        if (texts.length < 3) throw new Error("Zeitpunkt, Autor und Größe fehlen.");
        return texts
          .filter((text) => {
            const box = text.getBoundingClientRect();
            return controls.some(
              (each) =>
                box.left < each.right &&
                each.left < box.right &&
                box.top < each.bottom &&
                each.top < box.bottom,
            );
          })
          .map((text) => text.textContent);
      });
      expect.soft(covered, `Version ${number}`).toEqual([]);
    }
  });

test("the dialog after saving to the archive names a long file without scrolling sideways", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await uploadVersions(page, testInfo, LONG);
  await openDocument(page, LONG, errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: `In ${E2E_ARCHIVE_NAME} ablegen …` }).click();
  const dialog = page.getByRole("dialog", { name: `In ${E2E_ARCHIVE_NAME} ablegen` });
  await dialog.getByRole("button", { name: "Ablegen", exact: true }).click();
  await expect(dialog.getByText("Im Archiv abgelegt.")).toBeVisible({ timeout: 60_000 });
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await overflow(dialog)).toBe(0);
  // Das Symbol steht am Anfang des Links, nicht in der Mitte seiner Zeilen.
  const link = dialog.getByRole("link").first();
  const [text, icon] = [await link.boundingBox(), await link.locator("svg").boundingBox()];
  expect(text?.height).toBeGreaterThan(40);
  expect((icon?.y ?? 0) + (icon?.height ?? 0) - (text?.y ?? 0)).toBeLessThanOrEqual(20);
});

test("the question whether Claude may edit a file with a long name does not scroll sideways", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await uploadVersions(page, testInfo, LONG);
  await openDocument(page, LONG, errors);
  await expectEditorReady(page, errors);
  const token = await writeToken(page.request);
  const asked = callTool(page.request, token, "replace_text", {
    id: openFileId(page),
    search: "Schreibzeug",
    replace: "Claude",
  });
  const dialog = page.getByRole("dialog", { name: "Claude möchte dieses Dokument bearbeiten" });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await overflow(dialog)).toBe(0);
  await dialog.getByRole("button", { name: "Ablehnen" }).click();
  await asked;
});

test("on a phone the buttons in the list of versions are a finger's size", async ({ page }, testInfo) => {
  await uploadVersions(page, testInfo, "hello.docx");
  await page.setViewportSize({ width: 320, height: 740 });
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.locator('[data-version="1"]')).toBeVisible();
  for (const control of await page.locator("[data-version]").locator("a, button").all()) {
    const box = await control.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    // Auch am Rand zu treffen: Was die Liste abschneidet, zählt `boundingBox` mit.
    const hit = await control.evaluate((element) => {
      const { left, right, top, height } = element.getBoundingClientRect();
      return [left + 2, right - 2].map((x) =>
        element.contains(document.elementFromPoint(x, top + height / 2)),
      );
    });
    expect(hit).toEqual([true, true]);
  }
});

test("a long name of an author does not make the list of versions scroll sideways", async ({
  page,
}, testInfo) => {
  await signUp(page, {
    ...credentialsFor(testInfo),
    name: "Donaudampfschifffahrtsgesellschaftskapitaensanwaerterin",
  });
  await page.goto("/");
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.setViewportSize({ width: 320, height: 740 });
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.locator('[data-version="1"]')).toBeVisible();
  expect(await overflow(page.getByRole("dialog"))).toBe(0);
  // Der Trennpunkt bleibt beim Namen, statt allein in einer Zeile zu stehen.
  const author = page.locator('[data-version="1"] span', { hasText: /^·\s*Donaudampf/ });
  const [dot, letter] = await author.evaluate((element) => {
    const texts = [...element.childNodes].filter((node) => node instanceof Text && node.data);
    const topOf = (node: Node | undefined) => {
      const range = document.createRange();
      if (node) range.setStart(node, 0);
      if (node) range.setEnd(node, 1);
      return range.getClientRects()[0]?.top;
    };
    return [topOf(texts[0]), topOf(texts[1])];
  });
  expect(dot).toBeDefined();
  expect(dot).toBe(letter);
});

for (const width of [320, 1280])
  test(`the list of versions does not cut off the focus ring of a button (${width} px)`, async ({
    page,
  }, testInfo) => {
    await uploadVersions(page, testInfo, "hello.docx");
    await page.setViewportSize({ width, height: 740 });
    await rowAction(page, "hello.docx", "Versionen");
    await expect(page.locator('[data-version="1"]')).toBeVisible();
    // Der Ring ragt 4 px hinaus: 2 px Abstand und 2 px Linie (ui/button.tsx).
    const room = await page.getByRole("list", { name: "Versionen" }).evaluate((list) => {
      const box = list.getBoundingClientRect();
      const controls = [...list.querySelectorAll("a, button")].map((each) => each.getBoundingClientRect());
      return Math.min(...controls.flatMap(({ left, right }) => [left - box.left, box.right - right]));
    });
    expect(room).toBeGreaterThanOrEqual(4);
  });

test("on a phone the edge of a long list of versions runs through buttons, so one sees that it goes on", async ({
  page,
}, testInfo) => {
  await uploadVersions(page, testInfo, "hello.docx", 5);
  await page.setViewportSize({ width: 320, height: 740 });
  await rowAction(page, "hello.docx", "Versionen");
  await expect(page.locator('[data-version="1"]')).toBeAttached();
  const shown = await page.getByRole("list", { name: "Versionen" }).evaluate((list) => {
    const edge = list.getBoundingClientRect().bottom;
    return [...list.querySelectorAll("button")]
      .map((each) => each.getBoundingClientRect())
      .filter(({ top, bottom }) => top < edge && edge < bottom)
      .map(({ top }) => edge - top);
  });
  // Mindestens das Symbol in der Mitte des 44 px hohen Knopfes ist angeschnitten.
  expect(Math.max(0, ...shown)).toBeGreaterThanOrEqual(15);
});

test("in the English e-invoice no label breaks inside a word on a phone", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/rechnung.docx", "rechnung.docx");
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1280, height: 900 },
  });
  const english = await context.newPage();
  await signIn(english, credentialsFor(testInfo));
  const errors = collectErrors(english);
  await english.goto(page.url());
  await openDocument(english, "rechnung.docx", errors);
  await english.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
  await english.getByRole("menuitem", { name: "As e-invoice (ZUGFeRD)…" }).click();
  const dialog = english.getByRole("dialog", { name: "As e-invoice (ZUGFeRD)" });
  await expect(dialog.getByLabel("Country").first()).toBeVisible();
  for (const width of [360, 320]) {
    await english.setViewportSize({ width, height: 740 });
    expect.soft(await splitWords(dialog), `${width} px`).toEqual([]);
    expect.soft(await overflow(dialog), `${width} px`).toBe(0);
  }
  await context.close();
});

test("“Über Schreibzeug” does not break the address of the source code inside a word", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
  await page.getByRole("menuitem", { name: "Über Schreibzeug" }).click();
  const dialog = page.getByRole("dialog", { name: "Über Schreibzeug" });
  await expect(dialog.getByRole("link")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await splitWords(dialog)).toEqual([]);
  expect(await overflow(dialog)).toBe(0);
});

for (const width of [320, 1280])
  for (const key of ["Tab", "Shift+Tab"])
    test(`with ${key} through a long list of versions the focus ring is whole (${width} px)`, async ({
      page,
    }, testInfo) => {
      await uploadVersions(page, testInfo, "hello.docx", 6);
      await page.setViewportSize({ width, height: 740 });
      await rowAction(page, "hello.docx", "Versionen");
      await expect(page.locator('[data-version="1"]')).toBeAttached();
      const controls = page.getByRole("list", { name: "Versionen" }).locator("a, button");
      await (key === "Tab" ? controls.first() : controls.last()).focus();
      const cut: string[] = [];
      for (let step = (await controls.count()) - 1; step > 0; step -= 1) {
        await page.keyboard.press(key);
        const { name, room } = await page.locator(":focus").evaluate((element) => {
          const [box, list] = [
            element.getBoundingClientRect(),
            element.closest("ol")?.getBoundingClientRect(),
          ];
          if (!list) throw new Error("Der Fokus steht nicht in der Liste.");
          return {
            name: element.getAttribute("aria-label"),
            room: Math.min(box.top - list.top, list.bottom - box.bottom),
          };
        });
        if (room < 4) cut.push(`${name}: ${room} px`);
      }
      expect(cut).toEqual([]);
    });

test("“Über Schreibzeug” keeps the address of the source code within the text, also at 200 %", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Hilfe", exact: true }).click();
  await page.getByRole("menuitem", { name: "Über Schreibzeug" }).click();
  const link = page.getByRole("dialog", { name: "Über Schreibzeug" }).getByRole("link");
  await page.setViewportSize({ width: 320, height: 740 });
  const beyond = () =>
    link.evaluate(
      (element) =>
        element.getBoundingClientRect().right - (element.parentElement?.getBoundingClientRect().right ?? 0),
    );
  expect.soft(await beyond(), "100 %").toBeLessThanOrEqual(0.5);
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  expect.soft(await beyond(), "200 %").toBeLessThanOrEqual(0.5);
  expect.soft(await overflow(page.getByRole("dialog")), "200 %").toBe(0);
});

test("in the e-invoice no label runs into the next one at 200 % on a phone", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/rechnung.docx", "rechnung.docx");
  await openDocument(page, "rechnung.docx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: "Als E-Rechnung (ZUGFeRD) …" }).click();
  const dialog = page.getByRole("dialog", { name: "Als E-Rechnung (ZUGFeRD)" });
  await expect(dialog.getByLabel("Rechnungsnummer")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  const beyond = await dialog.evaluate((element) => {
    const labels = [...element.querySelectorAll("fieldset label > span:first-child")].map((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return { name: label.textContent, box: range.getBoundingClientRect() };
    });
    return labels.flatMap(({ name, box }) =>
      labels
        .filter(
          ({ box: next }) =>
            box.left < next.left && next.left < box.right && box.top < next.bottom && next.top < box.bottom,
        )
        .map((next) => `${name} auf ${next.name}: ${Math.round(box.right - next.box.left)} px`),
    );
  });
  expect(beyond).toEqual([]);
});
