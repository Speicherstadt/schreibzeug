import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { credentialsFor, row, rowAction, signUp } from "./app";

/** Legt Ordner über die API in den Papierkorb (der letzte steht oben), öffnet ihn und gibt die Ids zurück. */
const openTrash = async (page: Page, testInfo: TestInfo, names: string[]) => {
  await signUp(page, credentialsFor(testInfo));
  const ids: Record<string, string> = {};
  for (const name of names) {
    const made = await page.request.post("/api/folders", { data: { parentId: null, name } });
    expect(made.ok(), await made.text()).toBe(true);
    const { id } = (await made.json()) as { id: string };
    ids[name] = id;
    expect((await page.request.post(`/api/nodes/${id}/trash`)).ok()).toBe(true);
  }
  await page.goto("/trash");
  await expect(row(page, names[0] ?? "")).toBeVisible();
  return ids;
};

const restore = (page: Page, name: string) => page.getByRole("button", { name: `${name} wiederherstellen` });

/** Hält die Antwort auf das Wiederherstellen zurück, bis das Ergebnis aufgerufen wird; sie kommt vom Server oder scheitert. */
const holdRestore = async (page: Page, id: string | undefined, answer: "server" | "fails" | "proxy404") => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/nodes/${id}/restore`, async (route) => {
    await released;
    if (answer === "server") return route.continue();
    // Ein 404 ohne unseren Fehler im Inhalt sagt nichts über den Eintrag.
    if (answer === "proxy404") return route.fulfill({ status: 404, contentType: "text/plain", body: "404" });
    return route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  return release;
};

/** Geht rückwärts durch die Tabelle; was dabei den Fokus bekam und unter der Meldung lag (WCAG 2.4.11). */
const coveredOnTheWayBack = async (page: Page, steps: number) => {
  const covered: string[] = [];
  for (let step = 0; step < steps; step += 1) {
    await page.keyboard.press("Shift+Tab");
    const found = await page.evaluate(() => {
      const focused = document.activeElement?.closest("table") ? document.activeElement : null;
      const alert = document.querySelector('[role="alert"]')?.getBoundingClientRect();
      const box = focused?.getBoundingClientRect();
      if (!focused || !alert || !box || box.top >= alert.bottom || box.bottom <= alert.top) return null;
      return focused.getAttribute("aria-label") ?? focused.textContent;
    });
    if (found) covered.push(found);
  }
  return covered;
};

test.describe("messages of a file list", () => {
  for (const [what, width, name] of [
    ["on a desktop", 1280, "Ordner 00"],
    ["on a phone", 360, "Ordner 00"],
    ["on a phone, with a very long name", 360, `${"Protokoll der Mitgliederversammlung ".repeat(6)}.docx`],
  ] as const) {
    test(`a failure in a row far down is in view and hides nothing that has the focus (${what})`, async ({
      page,
    }, testInfo) => {
      const others = Array.from({ length: 20 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
      const ids = await openTrash(page, testInfo, [name, ...others]);
      await page.setViewportSize({ width, height: 640 });
      (await holdRestore(page, ids[name], "fails"))();
      const button = page.locator(`tr[data-id="${ids[name]}"]`).getByRole("button").first();
      await button.focus();
      await page.keyboard.press("Enter");
      const alert = page.getByRole("alert");
      await expect(alert).toContainText("nicht wiederhergestellt");
      await expect(alert).toBeInViewport({ ratio: 1 });
      // Zwei Knöpfe je Zeile, dann der Tabellenkopf.
      expect(await coveredOnTheWayBack(page, 46)).toEqual([]);
    });
  }

  for (const width of [1280, 360]) {
    test(`a failure does not cover the menu “Neu” (${width} px)`, async ({ page }, testInfo) => {
      await signUp(page, credentialsFor(testInfo));
      const made = await page.request.post("/api/folders", { data: { parentId: null, name: "Eins" } });
      const { id } = (await made.json()) as { id: string };
      await page.route(`**/api/nodes/${id}/trash`, (route) =>
        route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
      );
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await rowAction(page, "Eins", "In den Papierkorb");
      await expect(page.getByRole("alert")).toBeVisible();
      await page.getByRole("button", { name: "Neu", exact: true }).click();
      const covered = await page.getByRole("menu").evaluate((menu) =>
        [...menu.querySelectorAll('[role="menuitem"]')]
          .filter((item) => {
            const { x, y, width, height } = item.getBoundingClientRect();
            return !item.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })
          .map((item) => item.textContent),
      );
      expect(covered).toEqual([]);
    });
  }

  test("says so when the only entry was already gone", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins"]);
    // Wie aus einem anderen Tab.
    expect((await page.request.delete(`/api/nodes/${ids.Eins}`)).ok()).toBe(true);
    await restore(page, "Eins").click();
    await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("„Eins“ nicht wiederhergestellt");
  });

  test.describe("when the entry was already gone, the focus goes on to the next one", () => {
    test("restoring", async ({ page }, testInfo) => {
      const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
      // Wie aus einem anderen Tab.
      expect((await page.request.delete(`/api/nodes/${ids.Zwei}`)).ok()).toBe(true);
      await restore(page, "Zwei").press("Enter");
      await expect(page.getByRole("alert")).toContainText("„Zwei“ nicht wiederhergestellt");
      await expect(row(page, "Zwei")).toHaveCount(0);
      await expect(restore(page, "Eins")).toBeFocused();
    });

    test("deleting for good", async ({ page }, testInfo) => {
      const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
      expect((await page.request.delete(`/api/nodes/${ids.Zwei}`)).ok()).toBe(true);
      await page.getByRole("button", { name: "Zwei endgültig löschen" }).press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: "Endgültig löschen" }).press("Enter");
      await expect(page.getByRole("alert")).toContainText("„Zwei“ nicht gelöscht");
      await expect(row(page, "Zwei")).toHaveCount(0);
      await expect(restore(page, "Eins")).toBeFocused();
    });

    test("moving to the trash", async ({ page }, testInfo) => {
      const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
      for (const id of Object.values(ids))
        expect((await page.request.post(`/api/nodes/${id}/restore`)).ok()).toBe(true);
      await page.goto("/");
      await expect(row(page, "Eins")).toBeVisible();
      expect((await page.request.post(`/api/nodes/${ids.Eins}/trash`)).ok()).toBe(true);
      expect((await page.request.delete(`/api/nodes/${ids.Eins}`)).ok()).toBe(true);
      await rowAction(page, "Eins", "In den Papierkorb");
      await expect(page.getByRole("alert")).toContainText("„Eins“ nicht in den Papierkorb gelegt");
      await expect(row(page, "Eins")).toHaveCount(0);
      await expect(row(page, "Zwei").getByRole("link", { name: "Zwei" })).toBeFocused();
    });
  });

  for (const answer of ["fails", "proxy404"] as const)
    test(`a row that failed and goes later does not pull the focus into the list (${answer})`, async ({
      page,
    }, testInfo) => {
      await page.clock.install();
      const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
      (await holdRestore(page, ids.Eins, answer))();
      await restore(page, "Eins").click();
      await page.getByRole("alert").getByRole("button", { name: "Schließen" }).click();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      expect((await page.request.delete(`/api/nodes/${ids.Eins}`)).ok()).toBe(true);
      // Zurück im Fenster lädt die Liste neu.
      await page.clock.fastForward(120_000);
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      await expect(row(page, "Eins")).toHaveCount(0);
      await page.waitForTimeout(300);
      await expect(restore(page, "Zwei")).not.toBeFocused();
    });

  test("when two rows leave in one refresh, the focus goes on from the last one used", async ({
    page,
  }, testInfo) => {
    await openTrash(page, testInfo, ["Eins", "Zwei", "Drei", "Vier"]);
    let refresh = () => {};
    const ready = new Promise<void>((resolve) => {
      refresh = resolve;
    });
    await page.route("**/api/trash", async (route) => {
      await ready;
      // Eine Anfrage, die eine spätere abgelöst hat, gibt es dann nicht mehr.
      await route.continue().catch(() => {});
    });
    for (const name of ["Vier", "Eins"]) {
      const restored = page.waitForResponse((response) => response.url().endsWith("/restore"));
      await restore(page, name).press("Enter");
      await restored;
    }
    await page.waitForTimeout(200);
    refresh();
    await expect(row(page, "Vier")).toHaveCount(0);
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(restore(page, "Zwei")).toBeFocused();
  });

  test("a success that began before a failure does not take its message away", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins", "Zwei", "Drei"]);
    const release = await holdRestore(page, ids.Drei, "server");
    (await holdRestore(page, ids.Zwei, "fails"))();
    await restore(page, "Drei").click();
    await restore(page, "Zwei").click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("„Zwei“ nicht wiederhergestellt");
    release();
    await expect(row(page, "Drei")).toHaveCount(0);
    // Die Meldung ginge erst kurz nach der Zeile: abwarten, dann muss sie noch da sein.
    await page.waitForTimeout(500);
    await expect(alert).toContainText("„Zwei“ nicht wiederhergestellt");
  });

  test("says so when restoring fails only after the trash was emptied", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
    const release = await holdRestore(page, ids.Eins, "server");
    await restore(page, "Eins").click();
    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
    release();
    await expect(page.getByRole("alert")).toContainText("„Eins“ nicht wiederhergestellt");
  });

  test("a failure in one row leaves the focus of the next one alone", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins", "Zwei", "Drei"]);
    const fail = await holdRestore(page, ids.Drei, "fails");
    const pass = await holdRestore(page, ids.Zwei, "server");
    await restore(page, "Drei").press("Enter");
    await restore(page, "Zwei").press("Enter");
    fail();
    await expect(page.getByRole("alert")).toContainText("„Drei“ nicht wiederhergestellt");
    pass();
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(restore(page, "Eins")).toBeFocused();
  });

  test("the focus stays in the list when two neighbours leave it together", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins", "Zwei", "Drei"]);
    const releases = [
      await holdRestore(page, ids.Zwei, "server"),
      await holdRestore(page, ids.Eins, "server"),
    ];
    await restore(page, "Zwei").press("Enter");
    await restore(page, "Eins").press("Enter");
    for (const release of releases) release();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei")).toHaveCount(0);
    await expect(restore(page, "Drei")).toBeFocused();
  });

  test("the focus goes to an entry that came meanwhile when the last known one leaves", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.request.post("/api/folders", { data: { parentId: null, name: "Eins" } });
    await page.goto("/");
    await expect(row(page, "Eins")).toBeVisible();
    // Wie aus einem anderen Tab: Die Liste kennt „Zwei“ erst, wenn sie nach der Aktion neu lädt.
    expect((await page.request.post("/api/folders", { data: { parentId: null, name: "Zwei" } })).ok()).toBe(
      true,
    );
    await rowAction(page, "Eins", "In den Papierkorb");
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(row(page, "Zwei").getByRole("link", { name: "Zwei" })).toBeFocused();
  });

  test("leaves the focus alone when the last entry goes and the person is elsewhere", async ({
    page,
  }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins"]);
    const release = await holdRestore(page, ids.Eins, "server");
    await restore(page, "Eins").press("Enter");
    const field = page.getByRole("searchbox", { name: "Dateien suchen" });
    await field.focus();
    release();
    await expect(page.getByTestId("node-table-empty")).toBeVisible();
    // Der Fokus ginge erst kurz nach der Zeile weg: abwarten, dann muss er noch im Feld sein.
    await page.waitForTimeout(300);
    await expect(field).toBeFocused();
  });

  test("a long name without spaces stays inside the message on a phone", async ({ page }, testInfo) => {
    const name = "Jahresabschluss_2026_Entwurf_final_ueberarbeitet_Steuerberatung.docx";
    const ids = await openTrash(page, testInfo, [name]);
    await page.setViewportSize({ width: 360, height: 640 });
    (await holdRestore(page, ids[name], "fails"))();
    await restore(page, name).click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("nicht wiederhergestellt");
    expect(await alert.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("holding Enter restores one entry, not the whole trash", async ({ page }, testInfo) => {
    await openTrash(page, testInfo, ["Eins", "Zwei", "Drei"]);
    await restore(page, "Drei").focus();
    for (let press = 0; press < 40; press += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(30);
    }
    await page.keyboard.up("Enter");
    await expect(row(page, "Drei")).toHaveCount(0);
    await expect(page.locator("tr[data-node]")).toHaveCount(2);
  });
});
