import { expect, type Page, test } from "@playwright/test";
import { collectErrors, createFile, credentialsFor, expectEditorReady, openOwnFolder, signUp } from "./app";

/** Am Handy steht mancher Knopf weit rechts; sein Menü muss trotzdem ganz zu sehen sein (#394). */

// Wie phone.spec.ts: Nur so rechnet der Browser wie am Handy und macht die Seite breiter, wenn etwas übersteht.
test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

/** Öffnet jedes Menü der Menüleiste und der Werkzeugleiste und misst, wo es liegt und wie breit die Seite dabei ist. */
const placesOf = async (page: Page) => {
  const buttons = page.locator(
    ":is([role=menubar], [role=toolbar]):visible button[aria-haspopup]:visible:enabled",
  );
  const places: { label: string | null; left: number; right: number; page: number }[] = [];
  for (const button of await buttons.all()) {
    const label = (await button.getAttribute("aria-label")) ?? (await button.textContent());
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = button.locator("xpath=following-sibling::*[1]");
    const place = await panel.evaluate((node) => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right, page: document.documentElement.scrollWidth };
    });
    places.push({ label, ...place });
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }
  return places;
};

for (const { kind, menus } of [
  { kind: "Dokument", menus: 9 + 4 },
  { kind: "Tabelle", menus: 7 + 6 },
  { kind: "Präsentation", menus: 10 + 3 },
] as const)
  test(`on a phone every menu stays in the window (${kind})`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Neu");
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 667 });
      const places = await placesOf(page);
      expect(places).toHaveLength(menus);
      const outside = places.filter(
        ({ left, right, page: wide }) => left < 0 || right > width || wide > width,
      );
      expect.soft(outside, `${width} px`).toEqual([]);
    }
  });

test("turning the phone keeps an open menu in the window", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
  for (const name of ["Schriftfarbe", "Zeilenabstand und Einzug", "Tabelle"]) {
    await page.setViewportSize({ width: 390, height: 844 });
    const button = page.getByRole("toolbar").getByRole("button", { name, exact: true });
    await button.click();
    const panel = button.locator("xpath=following-sibling::*[1]");
    for (const [width, height] of [
      [844, 390],
      [320, 568],
      [568, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(
          () =>
            panel.evaluate((node) => {
              const { left, right } = node.getBoundingClientRect();
              return left >= 0 && right <= document.documentElement.clientWidth;
            }),
          `${name}, ${width} px`,
        )
        .toBe(true);
    }
    await page.keyboard.press("Escape");
  }
});

/** Was in einem offenen Menü rechts übersteht, und welche Knöpfe darin einander verdecken. */
const spillOf = (panel: Element) => {
  const box = panel.getBoundingClientRect();
  const buttons = [...panel.querySelectorAll("button")].map((button) => ({
    name: button.getAttribute("aria-label") ?? button.textContent,
    box: button.getBoundingClientRect(),
    cut: button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight,
  }));
  return {
    outside: buttons.filter((each) => each.box.right > box.right || each.cut).map(({ name }) => name),
    covered: buttons
      .filter((each, index) => {
        const next = buttons[index + 1]?.box;
        return next && next.top < each.box.bottom && next.left < each.box.right - 0.5;
      })
      .map(({ name }) => name),
  };
};

for (const kind of ["Dokument", "Tabelle", "Präsentation"] as const)
  test(`with type twice as large the entries stay in their menu (${kind})`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, kind, "Neu");
    await expectEditorReady(page, errors);
    await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const buttons = page.locator(
      ":is([role=menubar], [role=toolbar]):visible button[aria-haspopup]:visible:enabled",
    );
    // Bei dieser Schrift ist die Werkzeugleiste selbst schon etwas breiter; ein Menü darf nichts hinzufügen.
    const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
    const closed = await pageWidth();
    for (const button of await buttons.all()) {
      const label = (await button.getAttribute("aria-label")) ?? (await button.textContent());
      await button.click();
      const panel = button.locator("xpath=following-sibling::*[1]");
      expect.soft(await panel.evaluate(spillOf), `${label}`).toEqual({ outside: [], covered: [] });
      expect.soft(await pageWidth(), `${label}`).toBe(closed);
      await page.keyboard.press("Escape");
      await expect(button).toHaveAttribute("aria-expanded", "false");
    }
  });

/** Wörter, die mitten im Wort umbrechen, obwohl sie in einer eigenen Zeile des Eintrags Platz hätten. */
const brokenWords = (menu: Element) =>
  [...menu.querySelectorAll("[role^=menuitem]")].flatMap((entry) => {
    const style = getComputedStyle(entry);
    const icon = entry.querySelector("span[aria-hidden]")?.getBoundingClientRect().width;
    const room =
      entry.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight) -
      (icon === undefined ? 0 : icon + Number.parseFloat(style.columnGap));
    const walker = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
    const broken: string[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      for (const word of text.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const lines = [...range.getClientRects()];
        const width = lines.reduce((sum, line) => sum + line.width, 0);
        if (lines.length > 1 && width <= room) broken.push(`${word[0]} (${lines.length} Zeilen)`);
      }
    }
    return broken;
  });

/** Einträge, deren Text oder Kürzel rechts über den Eintrag hinausragt. */
const textPastEdge = (menu: Element) =>
  [...menu.querySelectorAll("[role^=menuitem]")]
    .filter((entry) => {
      const text = document.createRange();
      text.selectNodeContents(entry);
      return text.getBoundingClientRect().right > entry.getBoundingClientRect().right + 0.5;
    })
    .map((entry) => entry.textContent);

test("with type twice as large a shortcut leaves the words of its entry whole", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Werkzeuge", exact: true }).click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    for (const name of ["Bearbeiten", "Format", "Hilfe"]) {
      await page.getByRole("menubar").getByRole("menuitem", { name, exact: true }).click();
      const menu = page.getByRole("menu", { name, exact: true });
      expect.soft(await menu.evaluate(brokenWords), `${name}, ${width} px`).toEqual([]);
      expect.soft(await menu.evaluate(textPastEdge), `${name}, ${width} px`).toEqual([]);
      await page.keyboard.press("Escape");
    }
  }
});

test.describe("in English", () => {
  test.use({ locale: "en-US" });

  test("a menu lined up with its button's right edge does not run past the left one", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await page.setViewportSize({ width: 320, height: 667 });
    await page.getByRole("button", { name: "New", exact: true }).click();
    const box = await page.getByRole("menu", { name: "New", exact: true }).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(8);
  });
});
