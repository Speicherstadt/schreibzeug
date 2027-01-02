import { expect, type Page, type Route, type TestInfo, test } from "@playwright/test";
import { credentialsFor, goOffline, rename, row, rowAction, signUp, upload } from "./app";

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

/** Legt Ordner über die API an, öffnet „Meine Dateien“ und gibt die Ids zurück. */
const openFolder = async (page: Page, testInfo: TestInfo, names: string[]) => {
  await signUp(page, credentialsFor(testInfo));
  const ids: Record<string, string> = {};
  for (const name of names) {
    const made = await page.request.post("/api/folders", { data: { parentId: null, name } });
    expect(made.ok(), await made.text()).toBe(true);
    ids[name] = ((await made.json()) as { id: string }).id;
  }
  await page.goto("/");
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

/** Zurück im Fenster lädt die Liste neu; braucht `page.clock.install()`. */
const comeBack = async (page: Page) => {
  await page.clock.fastForward(120_000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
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
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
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
      await comeBack(page);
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
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
    release();
    await expect(page.getByRole("alert")).toContainText("„Eins“ nicht wiederhergestellt");
  });

  test("a failure that came while the trash was being emptied stays", async ({ page }, testInfo) => {
    const ids = await openTrash(page, testInfo, ["Eins", "Zwei"]);
    (await holdRestore(page, ids.Eins, "fails"))();
    let empty = () => {};
    const emptied = new Promise<void>((resolve) => {
      empty = resolve;
    });
    await page.route("**/api/trash", async (route) => {
      if (route.request().method() === "DELETE") await emptied;
      await route.fallback();
    });
    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
    await restore(page, "Eins").click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("„Eins“ nicht wiederhergestellt");
    empty();
    await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
    await expect(page.getByTestId("node-table-status")).toHaveText("Papierkorb geleert");
    await expect(alert).toContainText("„Eins“ nicht wiederhergestellt");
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

  test("confirms each restored entry above the table, the last one too", async ({ page }, testInfo) => {
    await openTrash(page, testInfo, ["Eins", "Zwei"]);
    const status = page.getByTestId("node-table-status");
    for (const name of ["Eins", "Zwei"]) {
      await restore(page, name).click();
      await expect(row(page, name)).toHaveCount(0);
      await expect(status).toHaveText(`„${name}“ wiederhergestellt`);
      await expect(status).not.toHaveClass(/sr-only/);
    }
  });

  test("confirms the second of two entries with the same name as well", async ({ page }, testInfo) => {
    await openTrash(page, testInfo, ["Eins"]);
    // Wiederhergestellt vertragen sich beide nur in verschiedenen Ordnern.
    const create = async (parentId: string | null, name: string) => {
      const made = await page.request.post("/api/folders", { data: { parentId, name } });
      expect(made.ok(), await made.text()).toBe(true);
      return ((await made.json()) as { id: string }).id;
    };
    const second = await create(await create(null, "Ablage"), "Eins");
    expect((await page.request.post(`/api/nodes/${second}/trash`)).ok()).toBe(true);
    await page.reload();
    await expect(row(page, "Eins")).toHaveCount(2);
    const status = page.getByTestId("node-table-status");
    await restore(page, "Eins").first().click();
    await expect(row(page, "Eins")).toHaveCount(1);
    await expect(status).toHaveText("„Eins“ wiederhergestellt");
    // Ein Screenreader liest vor, was sich in der Zeile ändert, nicht was gleich bleibt.
    const heard = await status.evaluateHandle((line) => {
      const texts: string[] = [];
      new MutationObserver(() => texts.push(line.textContent)).observe(line, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      return texts;
    });
    await restore(page, "Eins").click();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect.poll(() => heard.jsonValue()).toContain("„Eins“ wiederhergestellt");
  });

  test.describe("closing a failure with the keyboard", () => {
    const close = (page: Page) => page.getByRole("alert").getByRole("button", { name: "Schließen" });

    test("goes back to its row in the trash", async ({ page }, testInfo) => {
      const ids = await openTrash(page, testInfo, ["Eins", "Zwei", "Drei"]);
      (await holdRestore(page, ids.Eins, "fails"))();
      await restore(page, "Eins").press("Enter");
      await close(page).press("Enter");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(restore(page, "Eins")).toBeFocused();
    });

    test("goes back to its row in a folder", async ({ page }, testInfo) => {
      await openFolder(page, testInfo, ["Eins", "Zwei"]);
      await page.route("**/api/nodes/*/trash", (route) => route.fulfill({ status: 500, body: "kaputt" }));
      await rowAction(page, "Zwei", "In den Papierkorb");
      await close(page).press("Enter");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Zwei", exact: true })).toBeFocused();
    });

    test("goes to the note of an empty list", async ({ page }, testInfo) => {
      const ids = await openTrash(page, testInfo, ["Eins"]);
      expect((await page.request.delete(`/api/nodes/${ids.Eins}`)).ok()).toBe(true);
      await restore(page, "Eins").click();
      await expect(page.getByTestId("node-table-empty")).toContainText("Der Papierkorb ist leer.");
      await close(page).press("Enter");
      await expect(page.getByTestId("node-table-empty")).toBeFocused();
    });
  });

  test("closing a failure with the mouse does not scroll to its row", async ({ page }, testInfo) => {
    const others = Array.from({ length: 25 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
    const ids = await openTrash(page, testInfo, ["Eins", ...others]);
    (await holdRestore(page, ids.Eins, "fails"))();
    await restore(page, "Eins").click();
    const close = page.getByRole("alert").getByRole("button", { name: "Schließen" });
    await expect(close).toBeVisible();
    await row(page, "Ordner 25").scrollIntoViewIfNeeded();
    await expect(row(page, "Eins")).not.toBeInViewport();
    await close.click();
    await expect(restore(page, "Eins")).toBeFocused();
    await expect(row(page, "Eins")).not.toBeInViewport();
  });

  test.describe("moving an entry to another folder", () => {
    /** Mit der Tastatur; ohne Ziel eine Ebene hinauf. */
    const move = async (page: Page, name: string, into?: string) => {
      await page.getByRole("button", { name: `Aktionen für ${name}`, exact: true }).press("Enter");
      await page.getByRole("menuitem", { name: "Verschieben" }).press("Enter");
      const dialog = page.getByRole("dialog");
      const target = into ? `Ordner ${into} öffnen` : "Eine Ebene höher";
      await dialog.getByRole("button", { name: target, exact: true }).press("Enter");
      // `press` wartet nicht, bis der Zielordner geladen und der Knopf frei ist.
      const confirm = dialog.getByRole("button", { name: "Hierher verschieben" });
      await expect(confirm).toBeEnabled();
      await confirm.press("Enter");
    };

    test("says where it went and keeps the focus at the list", async ({ page }, testInfo) => {
      await openFolder(page, testInfo, ["Ablage", "Eins", "Zwei"]);
      const status = page.getByTestId("node-table-status");
      await move(page, "Eins", "Ablage");
      await expect(row(page, "Eins")).toHaveCount(0);
      await expect(status).toHaveText("„Eins“ nach „Ablage“ verschoben");
      await expect(page.getByRole("link", { name: "Zwei", exact: true })).toBeFocused();

      await page.getByRole("link", { name: "Ablage", exact: true }).click();
      await move(page, "Eins");
      await expect(page.getByTestId("node-table-empty")).toBeFocused();
      await expect(status).toHaveText("„Eins“ nach „Meine Dateien“ verschoben");
    });

    test("in the search the row stays, and so does the focus", async ({ page }, testInfo) => {
      await openFolder(page, testInfo, ["Ablage", "Eins"]);
      await page.goto("/search?q=eins");
      await move(page, "Eins", "Ablage");
      await expect(page.getByTestId("node-table-status")).toHaveText("„Eins“ nach „Ablage“ verschoben");
      await expect(page.getByRole("button", { name: "Aktionen für Eins", exact: true })).toBeFocused();
    });

    test("in “Zuletzt” the row goes to the top, and the focus stays with it", async ({ page }, testInfo) => {
      await openFolder(page, testInfo, ["Ablage"]);
      for (const name of ["Eins", "Zwei", "Drei"]) {
        const data = { parentId: null, name, format: "docx" };
        expect((await page.request.post("/api/files/blank", { data })).ok()).toBe(true);
      }
      await page.goto("/recent");
      await expect(page.locator("tr[data-node]").last()).toHaveAttribute("data-node", "Eins.docx");
      await move(page, "Eins.docx", "Ablage");
      await expect(page.getByTestId("node-table-status")).toHaveText("„Eins.docx“ nach „Ablage“ verschoben");
      await expect(page.locator("tr[data-node]").first()).toHaveAttribute("data-node", "Eins.docx");
      await expect(page.getByRole("button", { name: "Aktionen für Eins.docx", exact: true })).toBeFocused();
    });

    test("a move that fails says so in the dialog, and nothing above the list", async ({
      page,
    }, testInfo) => {
      const ids = await openFolder(page, testInfo, ["Ablage", "Eins"]);
      await page.route(`**/api/nodes/${ids.Eins}`, (route) =>
        route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
      );
      await move(page, "Eins", "Ablage");
      await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Nicht verschoben: Gestört.");
      await expect(page.getByTestId("node-table-status")).toHaveText("");
    });

    test("a move that failed does not pull the focus into the list when the row goes later", async ({
      page,
    }, testInfo) => {
      await page.clock.install();
      const ids = await openFolder(page, testInfo, ["Ablage", "Eins", "Zwei"]);
      await page.route(`**/api/nodes/${ids.Eins}`, (route) => route.fulfill({ status: 500, body: "kaputt" }));
      await move(page, "Eins", "Ablage");
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("alert")).toBeVisible();
      await dialog.getByRole("button", { name: "Abbrechen" }).click();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      expect((await page.request.post(`/api/nodes/${ids.Eins}/trash`)).ok()).toBe(true);
      await comeBack(page);
      await expect(row(page, "Eins")).toHaveCount(0);
      await page.waitForTimeout(300);
      await expect(page.locator("body")).toBeFocused();
    });

    test("a row moved in the search does not pull the focus into the list when it goes later", async ({
      page,
    }, testInfo) => {
      await page.clock.install();
      const ids = await openFolder(page, testInfo, ["Ablage", "Eins A", "Eins B"]);
      await page.goto("/search?q=eins");
      await move(page, "Eins A", "Ablage");
      await expect(page.getByTestId("node-table-status")).toHaveText("„Eins A“ nach „Ablage“ verschoben");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      expect((await page.request.post(`/api/nodes/${ids["Eins A"]}/trash`)).ok()).toBe(true);
      await comeBack(page);
      await expect(row(page, "Eins A")).toHaveCount(0);
      await page.waitForTimeout(300);
      await expect(page.locator("body")).toBeFocused();
    });

    test("moves only once the folder is there, so the message names the right one", async ({
      page,
    }, testInfo) => {
      const ids = await openFolder(page, testInfo, ["Ablage", "Eins"]);
      let answer = () => {};
      const answered = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route(`**/api/nodes?*${ids.Ablage}*`, async (route) => {
        await answered;
        await route.continue();
      });
      await rowAction(page, "Eins", "Verschieben");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Ordner Ablage öffnen" }).click();
      const confirm = dialog.getByRole("button", { name: "Hierher verschieben" });
      await expect(dialog.getByText("Lädt …")).toBeVisible();
      await expect(confirm).toBeDisabled();
      answer();
      await confirm.click();
      await expect(page.getByTestId("node-table-status")).toHaveText("„Eins“ nach „Ablage“ verschoben");
    });

    test("names the folder as it is called now, not as it was when last opened", async ({
      page,
    }, testInfo) => {
      const ids = await openFolder(page, testInfo, ["Ablage", "Eins"]);
      await page.getByRole("link", { name: "Ablage", exact: true }).click();
      await expect(page.getByTestId("node-table-empty")).toBeVisible();
      await page.goBack();
      await rename(page, "Ablage", "Archiv");
      await expect(row(page, "Archiv")).toBeVisible();
      let answer = () => {};
      const answered = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route(`**/api/nodes?*${ids.Ablage}*`, async (route) => {
        await answered;
        await route.continue();
      });
      await rowAction(page, "Eins", "Verschieben");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Ordner Archiv öffnen" }).click();
      const confirm = dialog.getByRole("button", { name: "Hierher verschieben" });
      await expect(confirm).toBeDisabled();
      answer();
      await confirm.click();
      await expect(page.getByTestId("node-table-status")).toHaveText("„Eins“ nach „Archiv“ verschoben");
    });

    test("long names stay inside the page on a phone", async ({ page }, testInfo) => {
      const long = "Jahresabschluss_2026_Entwurf_final_ueberarbeitet_Steuerberatung";
      await openFolder(page, testInfo, ["Ablage_fuer_abgeschlossene_Geschaeftsjahre_und_Pruefungen", long]);
      await page.setViewportSize({ width: 360, height: 640 });
      await move(page, long, "Ablage_fuer_abgeschlossene_Geschaeftsjahre_und_Pruefungen");
      const status = page.getByTestId("node-table-status");
      await expect(status).toContainText("verschoben");
      expect(await status.evaluate((line) => line.scrollWidth - line.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
});

test("in the search a message lies over the search field, and the table keeps its place", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Ablage"]);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.goto("/search?q=hello");
  await page.route("**/api/files/*/copy", (route) => route.fulfill({ status: 500, body: "kaputt" }));
  await expect(row(page, "hello.docx")).toBeVisible();
  const before = await page.getByTestId("node-table").boundingBox();
  await rowAction(page, "hello.docx", "Kopie erstellen");
  const alert = await page.getByRole("alert").boundingBox();
  const field = await page.getByRole("searchbox").boundingBox();
  expect(Math.abs((alert?.y ?? 0) - (field?.y ?? Number.NaN))).toBeLessThanOrEqual(2);
  expect((await page.getByTestId("node-table").boundingBox())?.y).toBe(before?.y);
});

/** Benennt „Eins“ um, bricht ab und lässt den Server erst danach nicht antworten; dazwischen läuft `before`. */
const renameThatIsLost = async (page: Page, before: () => Promise<void>) => {
  const held: Route[] = [];
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    held.push(route);
  });
  await rowAction(page, "Eins", "Umbenennen");
  await page.getByLabel("Neuer Name").fill("Zwei");
  await page.getByRole("button", { name: "Umbenennen", exact: true }).click();
  await expect.poll(() => held.length).toBe(1);
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await before();
  await held[0]?.abort("connectionreset");
};

/** Hinter dem Dialog ist die Seite für Screenreader nicht da: Erst eine neue Meldung danach hören sie. */
const markUnheard = async (page: Page) => {
  const alert = page.locator("section").getByRole("alert", { includeHidden: true });
  await expect(alert).toBeAttached();
  await alert.evaluate((element) => element.setAttribute("data-unheard", ""));
};
const expectSaidAgain = async (page: Page) => {
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator("[data-unheard]")).toHaveCount(0);
};

for (const how of ["Escape", "Abbrechen"])
  test(`a failure that comes behind an open dialog is said again when that closes (${how})`, async ({
    page,
  }, testInfo) => {
    await openFolder(page, testInfo, ["Eins"]);
    await renameThatIsLost(page, () => page.getByRole("button", { name: "Neuer Ordner" }).click());
    await markUnheard(page);
    if (how === "Escape") await page.keyboard.press("Escape");
    else await page.getByRole("button", { name: how }).click();
    await expectSaidAgain(page);
  });

test("a failure can be read on a phone with text twice as large", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await renameThatIsLost(page, async () => {});
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  const text = page.getByRole("alert").locator("span").first();
  await expect(text).toBeVisible();
  // Der Knopf daneben ließ ihm 60 px.
  expect((await text.boundingBox())?.width).toBeGreaterThan(160);
  await page.getByRole("alert").evaluate((bar) => bar.scrollIntoView({ block: "nearest" }));
  await expect(page.getByRole("alert").getByRole("button", { name: "Schließen" })).toBeInViewport({
    ratio: 1,
  });
});

/** Der Server führt die nächste Anfrage dieser Art aus, nur seine Antwort kommt nicht an. */
const loseAnswer = (page: Page, url: string, method: string) =>
  page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await route.fetch();
    await route.abort("connectionreset");
  });

const NO_ANSWER = "Keine Antwort vom Server:";

test.describe("an action that worked, but whose answer was lost", () => {
  test("“In den Papierkorb” says that it may have worked, and the focus goes on", async ({
    page,
  }, testInfo) => {
    await openFolder(page, testInfo, ["Eins", "Zwei"]);
    await loseAnswer(page, "**/api/nodes/*/trash", "POST");
    await rowAction(page, "Eins", "In den Papierkorb");
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} „Eins“ liegt vielleicht schon im Papierkorb.`,
    );
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Zwei", exact: true })).toBeFocused();
  });

  test("“Kopie erstellen” says that it may have worked, and the copy is listed", async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await upload(page, "test-files/hello.docx", "hello.docx");
    await loseAnswer(page, "**/api/files/*/copy", "POST");
    await rowAction(page, "hello.docx", "Kopie erstellen");
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} Von „hello.docx“ gibt es vielleicht schon eine Kopie.`,
    );
    await expect(page.locator("tr[data-node]")).toHaveCount(2);
  });

  test("restoring says that it may have worked, and the focus goes on", async ({ page }, testInfo) => {
    await openTrash(page, testInfo, ["Zwei", "Eins"]);
    await loseAnswer(page, "**/api/nodes/*/restore", "POST");
    await restore(page, "Eins").click();
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} „Eins“ ist vielleicht schon wiederhergestellt.`,
    );
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(restore(page, "Zwei")).toBeFocused();
  });

  test("deleting for good says that it may have happened, and the list shows it", async ({
    page,
  }, testInfo) => {
    await openTrash(page, testInfo, ["Zwei", "Eins"]);
    await loseAnswer(page, "**/api/nodes/*", "DELETE");
    await page.getByRole("button", { name: "Eins endgültig löschen" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} „Eins“ ist vielleicht schon endgültig gelöscht.`,
    );
    await expect(row(page, "Eins")).toHaveCount(0);
    await expect(restore(page, "Zwei")).toBeFocused();
  });

  test("“Papierkorb leeren” says that it may have happened, and the list shows it", async ({
    page,
  }, testInfo) => {
    await openTrash(page, testInfo, ["Zwei", "Eins"]);
    await loseAnswer(page, "**/api/trash", "DELETE");
    await page.getByRole("button", { name: "Papierkorb leeren" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} Der Papierkorb ist vielleicht schon geleert.`,
    );
    await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Papierkorb" })).toBeFocused();
  });

  test("“Verschieben” takes its row and dialog along, but not the message", async ({ page }, testInfo) => {
    await openFolder(page, testInfo, ["Ablage", "Eins", "Zwei"]);
    await rowAction(page, "Eins", "Verschieben");
    await page.getByRole("button", { name: "Ordner Ablage öffnen" }).click();
    const here = page.getByRole("button", { name: "Hierher verschieben" });
    await expect(here).toBeEnabled();
    // Die neue Liste erst, wenn die Meldung dasteht: Mit der Zeile geht dann der Dialog, ohne dass ihn jemand schließt.
    await loseAnswer(page, "**/api/nodes/*", "PATCH");
    const listings: Route[] = [];
    await page.route(/\/api\/nodes\?parent=/, (route) => {
      listings.push(route);
    });
    await here.click();
    await markUnheard(page);
    await page.unroute(/\/api\/nodes\?parent=/);
    for (const listing of listings) await listing.continue();
    await expect(row(page, "Eins")).toHaveCount(0);
    await expectSaidAgain(page);
    await expect(page.getByRole("alert")).toContainText(
      `${NO_ANSWER} „Eins“ ist vielleicht schon verschoben.`,
    );
    await expect(page.getByRole("link", { name: "Zwei", exact: true })).toBeFocused();
  });
});

test("a failure comes into view on a phone with text twice as large", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  const held: Route[] = [];
  await page.route("**/api/folders", (route) => {
    held.push(route);
  });
  // Die Seite steht oben, die Liste beginnt unter dem Fensterrand.
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect.poll(() => held.length).toBe(1);
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await held[0]?.abort("connectionreset");
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 0.95 });
});

test("a very long name leaves the reason in view on a phone", async ({ page }, testInfo) => {
  const name = `${"Protokoll der Mitgliederversammlung ".repeat(6)}2026`;
  await openFolder(page, testInfo, [name]);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/nodes/*/trash", (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );
  await rowAction(page, name, "In den Papierkorb");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("nicht in den Papierkorb gelegt: Gestört.");
  await expect(alert).toContainText("„Protokoll der");
  await expect(alert).toContainText("2026“");
  expect(await alert.evaluate((bar) => bar.scrollHeight - bar.clientHeight)).toBeLessThanOrEqual(0);
});

test("closing a failure whose outcome is open leads back to its row", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins", "Zwei"]);
  await page.route("**/api/nodes/*/trash", (route) => route.abort("connectionreset"));
  await rowAction(page, "Zwei", "In den Papierkorb");
  await page.getByRole("alert").getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByRole("link", { name: "Zwei", exact: true })).toBeFocused();
});

test("a failure does not scroll away the search field someone types in", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await renameThatIsLost(page, async () => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.addStyleTag({ content: "html { font-size: 200% }" });
    await page.locator('input[type="search"]').focus();
  });
  await expect(page.getByRole("alert")).toBeAttached();
  await page.waitForTimeout(300);
  await expect(page.locator('input[type="search"]')).toBeInViewport({ ratio: 1 });
});

test("a move that is refused after one without an answer takes back that it may have worked", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Ablage", "Eins"]);
  await rowAction(page, "Eins", "Verschieben");
  await page.getByRole("button", { name: "Ordner Ablage öffnen" }).click();
  const here = page.getByRole("button", { name: "Hierher verschieben" });
  await expect(here).toBeEnabled();
  let tries = 0;
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    tries++;
    if (tries === 1) return route.abort("connectionreset");
    return route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  await here.click();
  const inDialog = page.getByRole("dialog").getByRole("alert");
  await expect(inDialog).toHaveText(`${NO_ANSWER} „Eins“ ist vielleicht schon verschoben.`);
  // Der Knopf ist nur gesperrt, solange er sendet: Der nächste Versuch geht gleich von hier.
  await expect(here).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(inDialog).toHaveText("Nicht verschoben: Gestört.");
  await expect(here).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const { what, open, field, confirm, url, method } of [
  {
    what: "Umbenennen",
    open: (page: Page) => rowAction(page, "Eins", "Umbenennen"),
    field: "Neuer Name",
    confirm: "Umbenennen",
    url: "**/api/nodes/*",
    method: "PATCH",
  },
  {
    what: "Neuer Ordner",
    open: (page: Page) => page.getByRole("button", { name: "Neuer Ordner" }).click(),
    field: "Name des Ordners",
    confirm: "Anlegen",
    url: "**/api/folders",
    method: "POST",
  },
  {
    what: "Aus Vorlage",
    open: async (page: Page) => {
      await page.getByRole("button", { name: "Neu", exact: true }).click();
      await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
      await page.getByRole("dialog").getByRole("radio").first().check({ force: true });
    },
    field: "Name der neuen Datei",
    confirm: "Anlegen und öffnen",
    url: "**/api/files",
    method: "POST",
  },
])
  test(`the open dialog “${what}” says that it may have worked when only the answer was lost`, async ({
    page,
  }, testInfo) => {
    await openFolder(page, testInfo, ["Eins"]);
    await open(page);
    await page.getByLabel(field).fill("Neues");
    await loseAnswer(page, url, method);
    await page.getByRole("dialog").getByRole("button", { name: confirm, exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      `${NO_ANSWER} Vielleicht hat es trotzdem geklappt. Sieh in der Dateiliste nach.`,
    );
    await expect(page.locator("tr[data-node]").filter({ hasText: "Neues" })).toHaveCount(1);
  });

test("at 400 % zoom a failure leaves what has the focus in view", async ({ page }, testInfo) => {
  const names = Array.from({ length: 12 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
  await openFolder(page, testInfo, names);
  await page.setViewportSize({ width: 320, height: 256 });
  await page.route("**/api/nodes/*/trash", (route) => route.abort("connectionreset"));
  await rowAction(page, "Ordner 12", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("tr[data-node]").last().getByRole("button").last().focus();
  const hidden: string[] = [];
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press("Shift+Tab");
    const found = await page.evaluate(() => {
      const focused = document.activeElement as HTMLElement;
      const main = document.querySelector("main")?.getBoundingClientRect();
      const alert = document.querySelector('[role="alert"]')?.getBoundingClientRect();
      const box = focused.getBoundingClientRect();
      if (!main || !alert) return "nichts da";
      const top = Math.max(box.top, main.top, alert.bottom);
      const seen = Math.min(box.bottom, main.bottom) - top;
      // WCAG 2.4.11: Es darf nicht ganz verdeckt sein; hier ist Platz für alles.
      return seen >= box.height - 1
        ? null
        : `${focused.getAttribute("aria-label") ?? focused.textContent}: ${seen}`;
    });
    if (found) hidden.push(found);
  }
  expect(hidden).toEqual([]);
});

const broken = (route: Route) =>
  route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });

const onlyPatch = (page: Page, answer: (route: Route, attempt: number) => Promise<void>) => {
  let tries = 0;
  return page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    tries += 1;
    return answer(route, tries);
  });
};

const chooseAblage = async (page: Page, name: string) => {
  await rowAction(page, name, "Verschieben");
  await page.getByRole("button", { name: "Ordner Ablage öffnen" }).click();
  const here = page.getByRole("button", { name: "Hierher verschieben" });
  await expect(here).toBeEnabled();
  return here;
};

test("a refused move does not take away a failure of another entry", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Ablage", "Eins", "Zwei"]);
  const held: Route[] = [];
  await page.route("**/api/nodes/*/trash", (route) => {
    held.push(route);
  });
  await rowAction(page, "Zwei", "In den Papierkorb");
  await expect.poll(() => held.length).toBe(1);
  const here = await chooseAblage(page, "Eins");
  await onlyPatch(page, (route, attempt) => (attempt === 1 ? route.abort("connectionreset") : broken(route)));
  await here.click();
  const inDialog = page.getByRole("dialog").getByRole("alert");
  await expect(inDialog).toContainText("vielleicht schon verschoben");
  const behind = page.locator("section").getByRole("alert", { includeHidden: true });
  if (held[0]) await broken(held[0]);
  await expect(behind).toContainText("„Zwei“ nicht in den Papierkorb gelegt: Gestört.");
  await here.click();
  await expect(inDialog).toHaveText("Nicht verschoben: Gestört.");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("„Zwei“ nicht in den Papierkorb gelegt: Gestört.");
});

test("emptying the trash takes away a failure that came behind its question", async ({ page }, testInfo) => {
  const ids = await openFolder(page, testInfo, ["Eins", "Zwei"]);
  for (const id of Object.values(ids)) await page.request.post(`/api/nodes/${id}/trash`);
  await page.goto("/trash");
  const held: Route[] = [];
  await page.route("**/api/nodes/*/restore", (route) => {
    held.push(route);
  });
  await page.getByRole("button", { name: "Eins wiederherstellen" }).click();
  await expect.poll(() => held.length).toBe(1);
  await page.getByRole("button", { name: "Papierkorb leeren" }).click();
  if (held[0]) await broken(held[0]);
  await expect(page.locator("section").getByRole("alert", { includeHidden: true })).toContainText("„Eins“");
  await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  await expect(page.getByTestId("node-table-status")).toHaveText("Papierkorb geleert");
  await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 2_000 });
});

test("a folder created after Abbrechen takes away a failure that stood when it was sent", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const trash: Route[] = [];
  const folders: Route[] = [];
  await page.route("**/api/nodes/*/trash", (route) => {
    trash.push(route);
  });
  await page.route("**/api/folders", (route) => {
    folders.push(route);
  });
  await rowAction(page, "Eins", "In den Papierkorb");
  await expect.poll(() => trash.length).toBe(1);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  if (trash[0]) await broken(trash[0]);
  await expect(page.locator("section").getByRole("alert", { includeHidden: true })).toContainText("„Eins“");
  await page.getByLabel("Name des Ordners").fill("Neues");
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect.poll(() => folders.length).toBe(1);
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await folders[0]?.continue();
  await expect(row(page, "Neues")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 2_000 });
});

test("a second move without a network does not say that nothing was moved", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Ablage", "Eins"]);
  const here = await chooseAblage(page, "Eins");
  await onlyPatch(page, async (route, attempt) => {
    if (attempt > 1) return route.abort("internetdisconnected");
    // Der Server verschiebt, dann fällt das Netz aus.
    await route.fetch();
    await goOffline(page);
    await route.abort("connectionreset");
  });
  await here.click();
  const inDialog = page.getByRole("dialog").getByRole("alert");
  await expect(inDialog).toContainText("vielleicht schon verschoben");
  await here.click();
  await page.waitForTimeout(500);
  await expect.soft(inDialog).not.toContainText("Nicht verschoben", { timeout: 1_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alert")).toContainText("„Eins“ ist vielleicht schon verschoben.", {
    timeout: 2_000,
  });
});

test("after a refused second move the row stays and does not pull the focus later", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  const ids = await openFolder(page, testInfo, ["Ablage", "Eins", "Zwei"]);
  const here = await chooseAblage(page, "Eins");
  await onlyPatch(page, (route, attempt) => (attempt === 1 ? route.abort("connectionreset") : broken(route)));
  await here.click();
  const inDialog = page.getByRole("dialog").getByRole("alert");
  await expect(inDialog).toContainText("vielleicht schon verschoben");
  await here.click();
  await expect(inDialog).toHaveText("Nicht verschoben: Gestört.");
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect((await page.request.post(`/api/nodes/${ids.Eins}/trash`)).ok()).toBe(true);
  await comeBack(page);
  await expect(row(page, "Eins")).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.locator("body")).toBeFocused();
});

test("a move in the search whose answer was lost does not pull the focus later", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  const ids = await openFolder(page, testInfo, ["Ablage", "Eins A", "Eins B"]);
  await page.goto("/search?q=eins");
  const here = await chooseAblage(page, "Eins A");
  await onlyPatch(page, async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await here.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("vielleicht schon verschoben");
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect((await page.request.post(`/api/nodes/${ids["Eins A"]}/trash`)).ok()).toBe(true);
  await comeBack(page);
  await expect(row(page, "Eins A")).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.locator("body")).toBeFocused();
});

test("with large text nothing that has the focus lies under the message", async ({ page }, testInfo) => {
  const names = Array.from({ length: 8 }, (_, at) => `Protokoll der Mitgliederversammlung ${at}`);
  await openFolder(page, testInfo, names);
  await page.route("**/api/nodes/*/trash", broken);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  await rowAction(page, names[7] ?? "", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await row(page, names[7] ?? "")
    .getByRole("button")
    .last()
    .focus();
  expect(await coveredOnTheWayBack(page, 24)).toEqual([]);
});

/** Zählt die Meldungen, die über der Liste neu ins DOM kommen: Jede liest ein Screenreader vor. */
const countAlerts = (page: Page) =>
  page.evaluate(() => {
    const counter = window as unknown as { alerts: string[] };
    counter.alerts = [];
    new MutationObserver((changes) => {
      for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes]))
        if (node instanceof HTMLElement && node.matches('section [role="alert"]'))
          counter.alerts.push(node.textContent ?? "");
    }).observe(document.body, { childList: true, subtree: true });
  });
const alertsSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { alerts: string[] }).alerts.length);

test("a failure without a dialog is said once, also when a dialog opens and closes later", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.route("**/api/nodes/*/trash", broken);
  await countAlerts(page);
  await rowAction(page, "Eins", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  for (let round = 0; round < 2; round += 1) {
    await page.getByRole("button", { name: "Neuer Ordner" }).click();
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
  await page.waitForTimeout(300);
  expect(await alertsSeen(page)).toBe(1);
});

for (const { where, width, height } of [
  { where: "", width: 1280, height: 640 },
  { where: " on a phone held sideways", width: 640, height: 360 },
])
  test(`the row of a failure stays in view with its message${where}`, async ({ page }, testInfo) => {
    const names = Array.from({ length: 14 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
    await openFolder(page, testInfo, names);
    await page.setViewportSize({ width, height });
    await page.route("**/api/nodes/*/trash", broken);
    await rowAction(page, "Ordner 14", "In den Papierkorb");
    await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(row(page, "Ordner 14").getByRole("button").last()).toBeInViewport({ ratio: 1 });
  });

test("holding Enter sends a move that fails only once", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Ablage", "Eins"]);
  const here = await chooseAblage(page, "Eins");
  let sent = 0;
  await onlyPatch(page, (route, attempt) => {
    sent = attempt;
    return broken(route);
  });
  await here.focus();
  for (let press = 0; press < 20; press += 1) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(30);
  }
  await page.keyboard.up("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Nicht verschoben: Gestört.");
  await expect(here).toBeFocused();
  expect(sent).toBe(1);
});

test("on a phone held sideways, with the browser's text twice as large, nothing that has the focus lies under the message", async ({
  page,
}, testInfo) => {
  const names = Array.from({ length: 12 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
  await openFolder(page, testInfo, names);
  await page.route("**/api/nodes/*/trash", broken);
  await rowAction(page, "Ordner 12", "In den Papierkorb");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.setViewportSize({ width: 640, height: 360 });
  // Wie in den Einstellungen des Browsers: Nur der folgt `rem` in einer Media Query, nicht der Schrift von `html`.
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe("32px");
  await row(page, "Ordner 12").getByRole("button").last().focus();
  expect(await coveredOnTheWayBack(page, 24)).toEqual([]);
});

/** Schickt „Neuer Ordner“ ab und schließt den Dialog; die Antworten kommen erst, wenn der Test sie freigibt. */
const createLate = async (page: Page, names: string[]) => {
  const held: Route[] = [];
  await page.route("**/api/folders", (route) => {
    held.push(route);
  });
  for (const [at, name] of names.entries()) {
    await page.getByRole("button", { name: "Neuer Ordner" }).click();
    await page.getByLabel("Name des Ordners").fill(name);
    await page.getByRole("button", { name: "Anlegen", exact: true }).click();
    await expect.poll(() => held.length).toBe(at + 1);
    await page.getByRole("button", { name: "Abbrechen" }).click();
  }
  return held;
};

test("the focus on “Schließen” stays there when the next failure comes", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const held = await createLate(page, ["A", "B"]);
  await held[0]?.abort("connectionreset");
  const close = page.getByRole("alert").getByRole("button", { name: "Schließen" });
  await close.focus();
  await held[1]?.abort("connectionreset");
  await expect(page.getByRole("alert")).toContainText("„B“");
  await expect(close).toBeFocused();
});

test("the focus on “Schließen” goes to the list when a late success takes the failure away", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const held = await createLate(page, ["A"]);
  await held[0]?.abort("connectionreset");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.unroute("**/api/folders");
  const [late] = await createLate(page, ["B"]);
  await page.getByRole("alert").getByRole("button", { name: "Schließen" }).focus();
  await late?.continue();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest("tr[data-node]") !== null))
    .toBe(true);
});

const status = (page: Page) => page.getByTestId("node-table-status");

test("a folder that is created after “Abbrechen” says so", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const [late] = await createLate(page, ["Belege"]);
  await late?.continue();
  await expect(status(page)).toHaveText("„Belege“ angelegt");
});

test("a folder that is created while another dialog is open says so once that closes", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const [late] = await createLate(page, ["Belege"]);
  await rowAction(page, "Eins", "Umbenennen");
  await late?.continue();
  await expect(row(page, "Belege")).toHaveCount(1);
  // Hinter dem Dialog hört es niemand.
  await expect(status(page)).toHaveText("");
  await page.keyboard.press("Escape");
  await expect(status(page)).toHaveText("„Belege“ angelegt");
});

test("two folders that are created while another dialog is open are both named", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const late = await createLate(page, ["Belege", "Rechnungen"]);
  await rowAction(page, "Eins", "Umbenennen");
  for (const route of late) await route.continue();
  await expect(row(page, "Belege")).toHaveCount(1);
  await expect(row(page, "Rechnungen")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(status(page)).toContainText("„Belege“ angelegt");
  await expect(status(page)).toContainText("„Rechnungen“ angelegt");
});

test("a folder that is created while its dialog is open closes it without a message", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await page.getByLabel("Name des Ordners").fill("Belege");
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(row(page, "Belege")).toBeVisible();
  await expect(status(page)).toHaveText("");
});

test("a note that was not created is named with its extension", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  const held: Route[] = [];
  await page.route("**/api/files/blank", (route) => {
    held.push(route);
  });
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Notiz (Markdown)" }).click();
  await page.getByLabel("Name der Notiz").fill("Merkzettel");
  await page.getByRole("button", { name: "Anlegen und öffnen" }).click();
  await expect.poll(() => held.length).toBe(1);
  await page.getByRole("button", { name: "Abbrechen" }).click();
  await held[0]?.abort("connectionreset");
  await expect(page.getByRole("alert")).toContainText("„Merkzettel.md“");
});

test("a list from before that cannot be loaded again is a note, not a second alarm", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await rowAction(page, "Eins", "In den Papierkorb");
  await expect(page.getByRole("alert")).toContainText("„Eins“ liegt vielleicht schon im Papierkorb.");
  // Nach drei Wiederholungen (1 + 2 + 4 s).
  await expect(
    page.locator("section").getByText("Liste nicht aktualisiert: Der Server ist nicht erreichbar."),
  ).toBeVisible({
    timeout: 12_000,
  });
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(row(page, "Eins")).toBeVisible();
});

test("the focus that a failure hands to the list is in view, also far down", async ({ page }, testInfo) => {
  const names = Array.from({ length: 40 }, (_, at) => `Ordner ${String(at + 10)}`);
  await openFolder(page, testInfo, names);
  await page.setViewportSize({ width: 1000, height: 600 });
  const held = await createLate(page, ["A"]);
  await held[0]?.abort("connectionreset");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.unroute("**/api/folders");
  const [late] = await createLate(page, ["Zz"]);
  await row(page, "Ordner 49").scrollIntoViewIfNeeded();
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Schließen" })
    .evaluate((button) => button.focus({ preventScroll: true }));
  await late?.continue();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator("tr[data-node] a:focus")).toBeInViewport();
});

test("a list from before that the server refuses to load again is an alarm", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.route(/\/api\/nodes\?parent=/, (route) =>
    route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }),
  );
  const [late] = await createLate(page, ["Belege"]);
  await late?.continue();
  await expect(page.getByRole("alert")).toHaveText("Gestört.", { timeout: 12_000 });
  await expect(row(page, "Eins")).toBeVisible();
});

test("without a network a list from before says that it is not up to date", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.context().setOffline(true);
  await rowAction(page, "Eins", "In den Papierkorb");
  await expect(page.getByRole("alert")).toContainText("„Eins“ nicht in den Papierkorb gelegt");
  const note = "Liste nicht aktualisiert: Der Server ist nicht erreichbar.";
  await expect(page.locator("section").getByText(note)).toBeVisible();
  // Die Zeile des Rahmens stand schon vorher da; nur so sagen Screenreader es zuverlässig an.
  await expect(page.getByTestId("page-status")).toHaveText(note);
  await page.context().setOffline(false);
  await expect(page.locator("section").getByText(note)).toHaveCount(0);
});

test("in the search a list from before is a note too, not a second alarm", async ({ page }, testInfo) => {
  await openFolder(page, testInfo, ["Einmalig"]);
  await page.goto("/search?q=Einmalig");
  await expect(row(page, "Einmalig")).toBeVisible();
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await rowAction(page, "Einmalig", "In den Papierkorb");
  await expect(
    page.locator("section").getByText("Liste nicht aktualisiert: Der Server ist nicht erreichbar."),
  ).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("alert")).toHaveCount(1);
});

test("the failure in “Neu aus Vorlage” is in view on a phone with text twice as large", async ({
  page,
}, testInfo) => {
  await openFolder(page, testInfo, ["Eins"]);
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio").first().check({ force: true });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  await page.route("**/api/files", (route) => route.abort("connectionreset"));
  await dialog.getByRole("button", { name: "Anlegen und öffnen" }).click();
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 0.99 });
});

const LISTS = [
  { path: "/recent", url: /\/api\/recent/ },
  { path: "/shared", url: /\/api\/shared/ },
  { path: "/trash", url: /\/api\/trash/ },
];
for (const { path, url } of LISTS) {
  test(`${path}: a list from before that cannot be loaded again is a note`, async ({ page }, testInfo) => {
    await page.clock.install();
    await signUp(page, credentialsFor(testInfo));
    const loaded = page.waitForResponse((response) => url.test(response.url()) && response.ok());
    await page.goto(path);
    await loaded;
    await page.route(url, (route) => route.abort("connectionrefused"));
    await page.clock.fastForward(120_000);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    const note = "Liste nicht aktualisiert: Der Server ist nicht erreichbar.";
    await expect(async () => {
      await page.clock.fastForward(5_000);
      await expect(page.locator("section").getByText(note)).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}
