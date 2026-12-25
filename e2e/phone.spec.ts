import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  row,
  rowAction,
  rowMenuButton,
  signUp,
  upload,
} from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/** A phone held upright, as in Kontext's tab "Dokumente" or a phone's browser. */
const PHONE_WIDTH = 390;
test.use({ viewport: { width: PHONE_WIDTH, height: 800 }, isMobile: true, hasTouch: true });

/**
 * The page is as wide as the screen: nothing to scroll sideways, nothing cut off at the edge. Not
 * against `innerWidth`: on a phone the layout viewport grows with a page that is too wide.
 */
const expectFitsTheScreen = async (page: Page, width = PHONE_WIDTH) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

/** A finger's height and width (WCAG 2.5.5, Apple's 44 pt). */
const expectFingerSized = async (target: Locator) => {
  const box = await target.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(box?.width).toBeGreaterThanOrEqual(44);
};

test("files and the editor fit a phone's screen", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, "hello.docx");
  await expectFitsTheScreen(page);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await page.getByLabel("Name des Ordners").fill("Ein Ordner mit einem sehr langen Namen Kunde Meyer");
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await page.getByRole("link", { name: "Ein Ordner mit einem sehr langen Namen Kunde Meyer" }).click();
  await upload(page, helloDocx, "hello.docx");
  await page.goto("/search?q=hello");
  const field = page.getByRole("searchbox", { name: "Dateien suchen" });
  await expect(field).toBeInViewport();
  // A finger's height (44 px), and no key to promise on a screen without a keyboard.
  expect((await field.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId("search-key-hint")).toBeHidden();
  const hit = row(page, "hello.docx").filter({ hasText: "Meyer" });
  await expect(hit.getByRole("link", { name: "hello.docx", exact: true })).toBeVisible();
  // Too long for the screen, the path is cut at its start: the folder at its end stays in view.
  expect(await lastFolderInView(page)).toBe(true);
  await expectFitsTheScreen(page);
  await page.goto("/");

  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  await expectFitsTheScreen(page);
  // The document gets the room: one row of buttons, which show only their icons and keep their names.
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeInViewport();
  await expect(page.getByRole("toolbar", { name: "Formatierung" })).toBeHidden();
  await expect(page.getByRole("menubar", { name: "Menü" })).toBeHidden();

  // The menus, the file's buttons and the toolbar come with "Werkzeuge".
  await page.getByRole("button", { name: "Werkzeuge" }).click();
  await expect(page.getByRole("menubar", { name: "Menü" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Teilen", exact: true })).toBeInViewport();
  await expect(page.getByRole("toolbar", { name: "Formatierung" })).toBeInViewport();
  await expectFitsTheScreen(page);
});

/** Whether the end of the path line of the first search hit lies inside the line's box. */
const lastFolderInView = (page: Page) =>
  page
    .getByTestId("search-place")
    .first()
    .evaluate((line) => {
      const text = line.querySelector("bdi")?.firstChild;
      if (!text?.textContent) return false;
      const range = document.createRange();
      range.setStart(text, text.textContent.length - 5);
      range.setEnd(text, text.textContent.length);
      const end = range.getBoundingClientRect();
      const box = line.getBoundingClientRect();
      return end.left >= box.left - 1 && end.right <= box.right + 1;
    });

/** Whether the engine shows the mobile view (word/Drawing/HtmlPage.js IsReaderMode); tests only. */
const inMobileView = async (page: Page): Promise<boolean> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(
    () =>
      (
        window as unknown as { editor?: { WordControl: { IsReaderMode(): boolean } } }
      ).editor?.WordControl.IsReaderMode() ?? false,
  );
};

/** "Als PDF herunterladen", without what changes from one PDF to the next (its time and id). */
const downloadPdf = async (page: Page): Promise<string> => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Als PDF herunterladen" }).click();
  const pdf = (await readFile((await (await download).path()) as string)).toString("latin1");
  return pdf.replace(/\/(CreationDate|ModDate) *\([^)]*\)|\/ID *\[[^\]]*\]|<xmp:\w+Date>[^<]*/g, "");
};

test("the password fields and their button take a finger", async ({ page }, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Passwort" });
  for (const label of ["Aktuelles Passwort", "Neues Passwort", "Neues Passwort wiederholen"]) {
    expect((await section.getByLabel(label, { exact: true }).boundingBox())?.height).toBeGreaterThanOrEqual(
      44,
    );
  }
  await expectFingerSized(section.getByRole("button", { name: "Passwort ändern" }));
  await expectFitsTheScreen(page);
});

test("a text document opens in the mobile view and its PDF keeps the pages", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  await expect.poll(() => inMobileView(page)).toBe(true);

  // The PDF is drawn from the pages, not from the screen's width: the same as with the pages shown.
  await page.getByRole("button", { name: "Werkzeuge" }).click();
  const fromMobileView = await downloadPdf(page);
  expect(await inMobileView(page)).toBe(true);

  // "Ansicht" switches back to the pages.
  await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Mobilansicht" }).click();
  await expect.poll(() => inMobileView(page)).toBe(false);
  expect(fromMobileView).toEqual(await downloadPdf(page));
});

test("a presentation keeps its slide list under the slide and its notes hidden", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, join(import.meta.dirname, "../test-files/vortrag.pptx"), "vortrag.pptx");
  await page.getByRole("link", { name: "vortrag.pptx", exact: true }).click();
  await expectEditorReady(page, errors);
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  // slide/api.js thumbnailsPosition, as the config "thumbnails-position" set it; tests only.
  const position = await frame.evaluate(() => {
    const win = window as unknown as {
      editor: { thumbnailsPosition: number };
      AscCommon: { thumbnailsPositionMap: { bottom: number } };
    };
    return win.editor.thumbnailsPosition === win.AscCommon.thumbnailsPositionMap.bottom;
  });
  expect(position).toBe(true);

  await page.getByRole("button", { name: "Werkzeuge" }).click();
  await page.getByRole("menubar").getByRole("menuitem", { name: "Ansicht", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Notizen" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  // The mobile mode switches the notes off; slide.ts allows them again, so the menu shows them.
  await page.getByRole("menuitemcheckbox", { name: "Notizen" }).click();
  const shown = () =>
    frame.evaluate(() =>
      (
        window as unknown as { editor: { WordControl: { IsNotesShown(): boolean } } }
      ).editor.WordControl.IsNotesShown(),
    );
  await expect.poll(shown).toBe(true);
  expect(errors).toEqual([]);
});

/**
 * How the engine's paint loop runs (common/Drawings/WorkEvents.js PaintMessageLoop on
 * HtmlPage.js WordControl); tests only.
 */
const paintLoop = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const loop = (
      window as unknown as {
        editor?: {
          WordControl: { paintMessageLoop: { isUseInterval: boolean; isUseRequestAnimationFrame: boolean } };
        };
      }
    ).editor?.WordControl.paintMessageLoop;
    return { everyFrame: loop?.isUseInterval === false, animationFrames: loop?.isUseRequestAnimationFrame };
  });
};

/**
 * Whether the text engine holds its pages back while they glide after a flick: its touch manager
 * scrolls as iScroll does then (common/Scrolls/mobileTouchManagerBase.js ScrollTo, isAnimating),
 * without a direction, so nothing moves; tests only.
 */
const holdsPagesWhileGliding = async (page: Page): Promise<boolean | undefined> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const control = (
      window as unknown as {
        editor?: {
          WordControl: {
            NoneRepaintPages: boolean;
            MobileTouchManager: { delegate: { ScrollTo(scroll: object): void } } | null;
          };
        };
      }
    ).editor?.WordControl;
    control?.MobileTouchManager?.delegate.ScrollTo({ isAnimating: true, directionLocked: 0 });
    return control?.NoneRepaintPages;
  });
};

test("a text document draws its pages while they glide after a flick", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  expect(await holdsPagesWhileGliding(page)).toBe(false);
  expect(errors).toEqual([]);
});

test.describe("on a screen as dense as today's phones", () => {
  test.use({ deviceScaleFactor: 3.5 });

  test("the engine draws at density 2 and lays the mobile view out at a size to read", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, helloDocx, "hello.docx");
    await page.getByRole("link", { name: "hello.docx", exact: true }).click();
    await expectEditorReady(page, errors);
    await expect.poll(() => inMobileView(page)).toBe(true);
    const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
    if (!frame) throw new Error("No engine frame.");
    // common/browser.js AscBrowser.retinaPixelRatio and word/Drawing/HtmlPage.js ReaderFontSizes; tests only.
    const drawn = await frame.evaluate(() => {
      const win = window as unknown as {
        AscCommon: { AscBrowser: { retinaPixelRatio: number } };
        editor: { WordControl: { ReaderFontSizes: number[]; ReaderFontSizeCur: number } };
      };
      const control = win.editor.WordControl;
      return {
        pixelRatio: win.AscCommon.AscBrowser.retinaPixelRatio,
        fontSize: control.ReaderFontSizes[control.ReaderFontSizeCur],
      };
    });
    expect(drawn).toEqual({ pixelRatio: 2, fontSize: 22 });
    expect(errors).toEqual([]);
  });
});

for (const file of ["hello.docx", "vortrag.pptx"]) {
  test(`${file} draws on every frame while a finger scrolls, not every 40 ms`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await page.getByRole("link", { name: file, exact: true }).click();
    await expectEditorReady(page, errors);
    expect(await paintLoop(page)).toEqual({ everyFrame: true, animationFrames: true });
    expect(errors).toEqual([]);
  });
}

test("a PDF gives its pages the width of the screen, without the page thumbnails beside them", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  // The host page's elements (engine/frame/editor/pdf/main/index.html).
  const layout = await frame.evaluate(() => ({
    pages: document.getElementById("editor_sdk")?.getBoundingClientRect().left,
    thumbnails: document.getElementById("thumbnails-list")?.getBoundingClientRect().width,
  }));
  expect(layout).toEqual({ pages: 0, thumbnails: 0 });
  expect(errors).toEqual([]);
});

for (const width of [360, 320])
  test(`with text at 200 % the account button stays on a ${width} px screen`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 740 });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    const account = page.getByRole("button", { name: "AB, Konto" });
    await expect(account).toBeVisible();
    const box = await account.boundingBox();
    expect.soft((box?.x ?? 0) + (box?.width ?? 0), "rechter Rand des Knopfs").toBeLessThanOrEqual(width);
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth), "Seite")
      .toBeLessThanOrEqual(width);
    // Das Zeichen bleibt ein Quadrat; nur die Versionsnummer gibt nach, und sie läuft nicht unter den Knopf.
    const mark = page.getByRole("link", { name: /^Schreibzeug/ }).locator("span");
    expect.soft(await mark.first().boundingBox(), "Zeichen").toMatchObject({ width: 56, height: 56 });
    expect.soft(box, "Konto-Knopf").toMatchObject({ width: 88, height: 88 });
    const version = await page.getByTestId("app-version").boundingBox();
    const [left, right] = [version?.x ?? 0, (version?.x ?? 0) + (version?.width ?? 0)];
    expect.soft(right - Math.max(left, box?.x ?? 0), "Versionsnummer unter dem Knopf").toBeLessThanOrEqual(0);
  });

test.describe("on a small phone (360 px)", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  /** Wie weit der aktive Punkt links und rechts aus der Navigationsleiste ragt; [0, 0] heißt ganz zu sehen. */
  const cutOff = (page: Page) =>
    page.getByRole("navigation", { name: "Bereiche" }).evaluate((bar) => {
      const active = bar.querySelector('[aria-current="page"]')?.getBoundingClientRect();
      const view = bar.getBoundingClientRect();
      return active && [Math.max(0, view.left - active.left), Math.max(0, active.right - view.right)];
    });

  for (const scheme of ["light", "dark"] as const) {
    test(`the navigation shows the current area on a page opened directly (${scheme})`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await signUp(page, credentialsFor(testInfo));
      // Langsames Netz: Die Schrift kommt nach der Seite, und die Ersatzschrift bis dahin ist schmaler. Mit ihr werden
      // die Punkte breiter und der aktive ragte wieder heraus.
      await page.addInitScript(() => {
        const style = document.createElement("style");
        style.textContent = `
          @font-face {
            font-family: "Schmal";
            src: local("Liberation Sans"), local("Arial"), local("DejaVu Sans");
            size-adjust: 70%;
          }
          :root { --font-sans: "Geist Variable", "Schmal" !important; }`;
        document.addEventListener("DOMContentLoaded", () => document.head.append(style));
      });
      await page.route("**/*.woff2", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await route.continue();
      });
      for (const [path, area] of [
        ["/", "Meine Dateien"],
        ["/recent", "Zuletzt"],
        ["/shared", "Für mich freigegeben"],
        ["/trash", "Papierkorb"],
        ["/settings", "Einstellungen"],
      ] as const) {
        await page.goto(path);
        await expect(page.locator('nav [aria-current="page"]')).toHaveText(area);
        await page.evaluate(() => document.fonts.ready);
        await expect.poll(() => cutOff(page), area).toEqual([0, 0]);
        // Nur die Leiste bewegt sich: weder die Seite noch der Fokus.
        expect(
          await page.evaluate(() => [
            window.scrollY,
            document.querySelector("main")?.scrollTop,
            document.activeElement?.tagName,
          ]),
          area,
        ).toEqual([0, 0, "BODY"]);
      }
      // Quer passt alles in die Leiste; zurück im Hochformat ist der Punkt wieder ganz zu sehen.
      await page.setViewportSize({ width: 740, height: 360 });
      await page.reload();
      await expect(page.locator('nav [aria-current="page"]')).toHaveText("Einstellungen");
      // Erst die Schrift, sonst rückte ihr Laden den Punkt nach dem Drehen zurecht.
      await page.evaluate(() => document.fonts.load("500 14px 'Geist Variable'"));
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
      await page.setViewportSize({ width: 360, height: 740 });
      await expect.poll(() => cutOff(page), "nach dem Drehen").toEqual([0, 0]);
      // Ein Wechsel, der nicht über die Leiste geht: die Marke führt zurück an den Anfang.
      await page.getByRole("link", { name: /^Schreibzeug/ }).click();
      await expect(page.locator('nav [aria-current="page"]')).toHaveText("Meine Dateien");
      await expect.poll(() => cutOff(page)).toEqual([0, 0]);
    });
  }

  test("the navigation follows a change of area whose names keep their width", async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/trash");
    // Wie mit einer Ersatzschrift ohne mittlere Stärke: Der aktive Punkt ist nicht breiter als die anderen, der
    // Wechsel allein ändert also keine Größe.
    await page.addStyleTag({ content: "nav a { font-weight: 400 !important; }" });
    await page.evaluate(() => document.fonts.load("400 14px 'Geist Variable'"));
    await expect.poll(() => cutOff(page)).toEqual([0, 0]);
    await page.getByRole("link", { name: /^Schreibzeug/ }).click();
    await expect(page.locator('nav [aria-current="page"]')).toHaveText("Meine Dateien");
    await expect.poll(() => cutOff(page)).toEqual([0, 0]);
  });

  test("the navigation lets the neighbours of the current area look in, so there is more to see", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    /** Wie viel vom Punkt links und rechts neben dem aktiven in der Leiste zu sehen ist. */
    const neighbours = () =>
      page.getByRole("navigation", { name: "Bereiche" }).evaluate((bar) => {
        const view = bar.getBoundingClientRect();
        const active = bar.querySelector('[aria-current="page"]');
        return [active?.previousElementSibling, active?.nextElementSibling].map((area) => {
          const box = area?.getBoundingClientRect();
          return box ? Math.min(box.right, view.right) - Math.max(box.left, view.left) : 0;
        });
      });
    /** Genug für das Symbol des Nachbarn: 10 px Rand und ein guter Teil der 16 px. */
    const expectNeighbours = async (label: string) => {
      await expect.poll(async () => Math.min(...(await neighbours())), label).toBeGreaterThanOrEqual(20);
      expect(await cutOff(page), label).toEqual([0, 0]);
    };
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 740 });
      for (const [path, area] of [
        ["/shared", "Für mich freigegeben"],
        ["/trash", "Papierkorb"],
      ] as const) {
        await page.goto(path);
        await expect(page.locator('nav [aria-current="page"]')).toHaveText(area);
        await page.evaluate(() => document.fonts.ready);
        await expectNeighbours(`${area}, ${width} px, direkt geöffnet`);
        // Vom letzten Punkt zurück: Die Leiste kommt von rechts.
        await page.getByRole("link", { name: "Einstellungen", exact: true }).click();
        await expect(page.locator('nav [aria-current="page"]')).toHaveText("Einstellungen");
        await expect.poll(() => cutOff(page)).toEqual([0, 0]);
        await page.goBack();
        await expect(page.locator('nav [aria-current="page"]')).toHaveText(area);
        await expectNeighbours(`${area}, ${width} px, von rechts`);
      }
    }
  });

  test("the navigation shows the start of an area wider than the bar, with text at 200 %", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/shared");
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    await page.evaluate(() => document.fonts.load("500 28px 'Geist Variable'"));
    // Mehrere Breiten: Jede Änderung richtet die Leiste neu aus, und der Anfang bleibt dabei zu sehen.
    for (const width of [361, 362, 363]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
      const [left, right] = (await cutOff(page)) ?? [];
      expect(left, `Anfang bei ${width} px`).toBe(0);
      expect(right, "breiter als die Leiste").toBeGreaterThan(0);
    }
  });

  test("with larger text the account button stays in the row of the app's name", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    const account = page.getByRole("button", { name: /, Konto$/ });
    const brand = page.getByRole("link", { name: /^Schreibzeug/ });
    for (const size of [100, 175, 200]) {
      await page.addStyleTag({ content: `html { font-size: ${size}%; }` });
      const [button, name] = [await account.boundingBox(), await brand.boundingBox()];
      expect(button?.y, `bei ${size} %`).toBeLessThan((name?.y ?? 0) + (name?.height ?? 0) / 2);
    }
  });

  test("an older version opens with its bar on the screen, its buttons finger-sized", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, helloDocx, "hello.docx");
    const fileId = (await row(page, "hello.docx").getByRole("link").getAttribute("href"))?.split("/").at(-1);
    const saved = await page.request.put(`/api/files/${fileId}/content`, { data: await readFile(helloDocx) });
    expect(saved.ok()).toBe(true);

    await rowAction(page, "hello.docx", "Versionen");
    await page.getByRole("link", { name: "Version 1 ansehen" }).click();
    await expectEditorReady(page, errors);
    const bar = page.getByRole("region", { name: "Ältere Version" });
    await expect(bar).toBeInViewport();
    await expectFingerSized(bar.getByRole("button", { name: "Wiederherstellen" }));
    await expectFingerSized(bar.getByRole("button", { name: "Zur aktuellen Version" }));
    await expectFitsTheScreen(page, 360);
    // Zu schmal für Text und Knöpfe nebeneinander: die Knöpfe rücken unter den Text, statt ihn zu quetschen.
    const text = await bar.getByText(/^Version 1 vom /).boundingBox();
    const restore = await bar.getByRole("button", { name: "Wiederherstellen" }).boundingBox();
    expect(restore?.y).toBeGreaterThanOrEqual((text?.y ?? Number.POSITIVE_INFINITY) + (text?.height ?? 0));
  });

  test("the list sorts and the row's menu opens with a finger, without anything sticking out", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, helloDocx, "hello.docx");
    await page.getByRole("button", { name: "Neuer Ordner" }).click();
    await page.getByLabel("Name des Ordners").fill("Ein Ordner mit einem sehr langen Namen Kunde Meyer");
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect(row(page, "Ein Ordner mit einem sehr langen Namen Kunde Meyer")).toBeVisible();
    await expectFitsTheScreen(page, 360);

    // The columns for the date and the size are hidden; their order is chosen from a menu.
    const sort = page.getByRole("button", { name: /^Sortieren/ });
    await expect(sort).toHaveAccessibleName("Sortieren: Name, aufsteigend");
    await expectFingerSized(sort);
    await expectFingerSized(
      page.getByRole("columnheader", { name: "Name", exact: true }).getByRole("button"),
    );
    await sort.click();
    const sortMenu = page.getByRole("menu", { name: /^Sortieren/ });
    await expect(sortMenu.getByRole("menuitemcheckbox", { name: "Name" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expectFingerSized(sortMenu.getByRole("menuitemcheckbox", { name: "Geändert" }));
    await sortMenu.getByRole("menuitemcheckbox", { name: "Geändert" }).click();
    await expect(page.getByRole("columnheader", { name: "Name", exact: true })).not.toHaveAttribute(
      "aria-sort",
    );
    await expect(page.getByTestId("node-table-status")).toHaveText("Sortiert nach Geändert, absteigend");
    // Without the columns, the button itself says how the list is sorted.
    await expect(sort).toHaveText("Geändert");
    await expect(sort).toHaveAccessibleName("Sortieren: Geändert, absteigend");

    const more = rowMenuButton(page, "hello.docx");
    await expect(more).toBeVisible();
    await expectFingerSized(more);
    await more.click();
    const menu = page.getByRole("menu", { name: "Aktionen für hello.docx" });
    const box = await menu.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
    await expectFingerSized(menu.getByRole("menuitem", { name: "Herunterladen" }));
    await page.keyboard.press("Escape");
    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(row(page, "hello (Kopie).docx")).toBeVisible();
    await expectFitsTheScreen(page, 360);

    // The menu of the last row opens upwards when there is no room below it.
    const last = page.getByTestId("node-table").locator("tbody tr").last();
    await last.getByRole("button", { name: /^Aktionen für/ }).click();
    const lastMenu = page.getByRole("menu", { name: /^Aktionen für/ });
    const lastBox = await lastMenu.boundingBox();
    expect(lastBox && lastBox.y >= 0 && lastBox.y + lastBox.height <= 740).toBe(true);
    await page.keyboard.press("Escape");

    // The trash is the same table: its button, too, is a finger's size.
    await rowAction(page, "hello (Kopie).docx", "In den Papierkorb");
    await page.goto("/trash");
    await expectFingerSized(page.getByRole("button", { name: "hello (Kopie).docx wiederherstellen" }));
    await expectFingerSized(page.getByRole("button", { name: "hello (Kopie).docx endgültig löschen" }));
    await expectFitsTheScreen(page, 360);
  });
});

test.describe("on a tablet without a mouse (820 px)", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("the row's buttons are there to see, with nothing to hover over", async ({ page }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, helloDocx, "hello.docx");
    const opacity = await rowMenuButton(page, "hello.docx").evaluate((element) => {
      let value = 1;
      for (let each: Element | null = element; each; each = each.parentElement)
        value *= Number(getComputedStyle(each).opacity);
      return value;
    });
    expect(opacity).toBe(1);
  });
});

test("the menus stay on a phone's screen", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);

  await page.getByRole("button", { name: "Werkzeuge" }).click();
  const menus = await page.getByRole("menubar").getByRole("menuitem").allTextContents();
  const offScreen: string[] = [];
  for (const name of menus) {
    await page.getByRole("menubar").getByRole("menuitem", { name, exact: true }).click();
    const box = await page.getByRole("menu", { name }).boundingBox();
    if (!box || box.x < 0 || box.x + box.width > PHONE_WIDTH) offScreen.push(name);
    await page.keyboard.press("Escape");
  }
  expect(offScreen).toEqual([]);
});

for (const file of ["hello.docx", "preise.xlsx", "vortrag.pptx", "rechnung.pdf"]) {
  test(`${file} runs the engine in its mobile mode on a phone`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, join(import.meta.dirname, "../test-files", file), file);
    await page.getByRole("link", { name: file, exact: true }).click();
    await expectEditorReady(page, errors);
    const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
    if (!frame) throw new Error("No engine frame.");
    // common/apiBase.js: `mobile: true` in the config (paint-loop.ts mobileConfig).
    const mobile = await frame.evaluate(
      () =>
        (window as unknown as { Asc: { editor?: { isMobileVersion?: boolean } } }).Asc.editor
          ?.isMobileVersion,
    );
    expect(mobile).toBe(true);
    // Only the engine's own errors: Chrome reports the spreadsheet's unload handler
    // (cell/view/WorkbookView.js) as a permissions policy violation, in any mode.
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });
}
