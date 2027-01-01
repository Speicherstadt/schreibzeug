import { expect, type Page, type Route, type TestInfo, test } from "@playwright/test";
import {
  createFolder,
  credentialsFor,
  openOwnFolder,
  row,
  rowAction,
  rowMenuButton,
  signUp,
  upload,
} from "./app";

/**
 * Der Dialog „Verschieben“ (#387, files/move-dialog.tsx): Er nennt immer den Ordner, in den es ginge, sagt, wenn
 * der sich nicht laden lässt, und behält den Fokus. files-offline.spec.ts prüft das Verschieben selbst ohne Netz.
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";
/** Ob es doch geklappt hat, weiß niemand, wenn nur die Antwort verloren ging (api/lost.ts). */
const NO_ANSWER = "Keine Antwort vom Server:";
const LISTINGS = /\/api\/nodes\?parent=/;

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const target = (page: Page) => page.getByTestId("move-target");
const here = (page: Page) => page.getByRole("button", { name: "Hierher verschieben" });
const focusInDialog = (page: Page) =>
  page.evaluate(() => Boolean(document.activeElement?.closest("dialog")) && document.activeElement?.tagName);

/** „hello.docx“ neben „Ablage“, darin „Belege“; der Dialog zum Verschieben der Datei ist offen. */
const openDialog = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await createFolder(page, "Ablage");
  const parentId = await row(page, "Ablage").getAttribute("data-id");
  const made = await page.request.post("/api/folders", { data: { name: "Belege", parentId } });
  expect(made.ok(), await made.text()).toBe(true);
  await rowAction(page, "hello.docx", "Verschieben");
  await expect(page.getByRole("button", { name: "Ordner Ablage öffnen" })).toBeVisible();
};

test("without a network a folder that cannot be loaded says so, and loads once it is back", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await press(page, "Ordner Ablage öffnen");
  await expect
    .soft(page.getByRole("dialog").getByRole("alert"))
    .toHaveText("Keine Verbindung. Der Ordner lädt, sobald sie wieder da ist.", { timeout: 3_000 });
  await expect(page.getByRole("button", { name: "Noch einmal" })).toHaveCount(0);
  await expect.soft(target(page)).toHaveText("Ablage");
  await expect(here(page)).toBeDisabled();
  expect.soft(await focusInDialog(page)).toBeTruthy();
  await page.context().setOffline(false);
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
  await expect(here(page)).toBeEnabled();
});

test("a folder the server fails to load says why, offers another try and a way back", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Ordner Ablage öffnen");
  const alert = page.getByRole("dialog").getByRole("alert");
  // Nach drei Wiederholungen (1 + 2 + 4 s).
  await expect(alert).toHaveText(UNREACHABLE, { timeout: 12_000 });
  await expect(target(page)).toHaveText("Ablage");
  await page.unroute(LISTINGS);
  await press(page, "Noch einmal");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(await focusInDialog(page)).toBeTruthy();
});

test("a folder that loads by itself takes “Noch einmal” away, but not the focus out of the dialog", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Ordner Ablage öffnen");
  const retry = page.getByRole("button", { name: "Noch einmal" });
  await expect(retry).toBeVisible();
  await page.unroute(LISTINGS);
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  // Zurück im Fenster lädt TanStack Query von selbst noch einmal.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Ablage" })).toBeFocused();
});

test("while a folder loads the target is its name, and one level up leads to where it lies", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  // Ohne Antwort: Bisher stand dort der oberste Ordner, und „Eine Ebene höher“ führte auch dorthin.
  await page.route(LISTINGS, () => {});
  await press(page, "Ordner Belege öffnen");
  await expect.soft(target(page)).toHaveText("Belege");
  await expect(here(page)).toBeDisabled();
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Ablage");
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
});

test("the focus stays in the dialog from folder to folder, down and up", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await page.getByRole("button", { name: "Ordner Ablage öffnen" }).focus();
  await page.keyboard.press("Enter");
  await expect(target(page)).toHaveText("Ablage");
  await expect.poll(() => focusInDialog(page)).toBeTruthy();
  const inside = page.getByRole("button", { name: "Ordner Belege öffnen" });
  await expect(inside).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(inside).toBeFocused();
  // Bis ganz nach oben; dort ist der Knopf fort.
  const up = page.getByRole("button", { name: "Eine Ebene höher" });
  while (await up.count()) {
    const shown = await target(page).textContent();
    await up.focus();
    await page.keyboard.press("Enter");
    await expect(target(page)).not.toHaveText(shown ?? "");
  }
  await expect(target(page)).toHaveText("Meine Dateien");
  await expect.poll(() => focusInDialog(page)).toBeTruthy();
});

test("a move that fails says so, until another folder is chosen", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
  );
  await here(page).click();
  const alert = page.getByRole("dialog").getByRole("alert");
  await expect(alert).toBeVisible();
  await expect.soft(alert).toHaveText(`${NO_ANSWER} „hello.docx“ ist vielleicht schon verschoben.`);
  await press(page, "Ordner Belege öffnen");
  await expect(target(page)).toHaveText("Belege");
  await expect(alert).toHaveCount(0);
});

test("a move that worked is confirmed at once, even if the lists cannot be loaded again", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await here(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 2_000 });
  await expect(page.getByTestId("node-table-status")).toHaveText("„hello.docx“ nach „Ablage“ verschoben");
});

test("on a phone the buttons are a finger's size", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const button of await page.getByRole("dialog").getByRole("button").all()) {
    const box = await button.boundingBox();
    const name = await button.evaluate((element) => element.ariaLabel ?? element.textContent);
    expect.soft(box?.height, `${name}`).toBeGreaterThanOrEqual(44);
    expect.soft(box?.width, `${name}`).toBeGreaterThanOrEqual(44);
  }
});

test("opened from the search, the target has a name while its folder loads and leads up from there", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await here(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/search?q=hello");
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(LISTINGS, async (route) => {
    await answered;
    await route.continue();
  });
  await rowAction(page, "hello.docx", "Verschieben");
  await expect.soft(target(page)).toHaveText("Dieser Ordner");
  // Wo es hinginge, weiß noch niemand; bisher ganz nach oben.
  const up = page.getByRole("button", { name: "Eine Ebene höher" });
  await expect.soft(up).toBeDisabled();
  answer();
  await expect(target(page)).toHaveText("Ablage");
  const above = await page
    .getByRole("dialog")
    .evaluate(() => fetch("/api/nodes?parent=root").then((response) => response.json()));
  await page.unroute(LISTINGS);
  await page.route(LISTINGS, () => {});
  await up.click();
  // Der Name steht schon in der Antwort davor, er wartet nicht auf die nächste.
  const [own] = above.children.filter(({ kind }: { kind: string }) => kind === "folder");
  await expect(target(page)).toHaveText(own.name);
});

test("the list is already named after its folder when the focus comes to it", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await page.getByRole("dialog").evaluate((dialog) => {
    const heard: (string | null)[] = [];
    Object.assign(window, { heard });
    dialog.addEventListener("focusin", ({ target: focused }) => {
      const label = (focused as Element).getAttribute("aria-labelledby");
      if (label) heard.push(document.getElementById(label)?.textContent ?? null);
    });
  });
  await press(page, "Ordner Ablage öffnen");
  await press(page, "Ordner Belege öffnen");
  await expect(target(page)).toHaveText("Belege");
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Ablage");
  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
    "Ablage",
    "Belege",
    "Ablage",
  ]);
});

test("a move that fails leaves the focus on its button, and a long folder name can be read", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  const long = `Rahmenvertrag_${"Wartung_und_Pflege_".repeat(6)}2026`;
  await page.keyboard.press("Escape");
  await createFolder(page, long);
  await rowAction(page, "hello.docx", "Verschieben");
  await press(page, `Ordner ${long} öffnen`);
  await expect(here(page)).toBeEnabled();
  expect.soft(await target(page).evaluate((name) => name.scrollWidth - name.clientWidth)).toBe(0);
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
  );
  await here(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await expect(here(page)).toBeFocused();
});

test("a move that fails leaves the focus on its button, also in a folder known from before", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await press(page, "Eine Ebene höher");
  // Der Ordner kommt jetzt aus dem Cache und lädt erst nach dem Fehler neu.
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await page.route("**/api/nodes/*", (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
  );
  await here(page).focus();
  const reloaded = page.waitForResponse(LISTINGS);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await reloaded;
  await expect(here(page)).toBeFocused();
});

test("a double click moves once", async ({ page }, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  const held: Route[] = [];
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    held.push(route);
  });
  await here(page).click();
  await expect.poll(() => held.length).toBe(1);
  await expect(here(page)).toHaveAttribute("aria-disabled", "true");
  await here(page).click({ force: true });
  await page.waitForTimeout(300);
  expect(held).toHaveLength(1);
  await held[0]?.continue();
  await expect(page.getByTestId("node-table-status")).toHaveText("„hello.docx“ nach „Ablage“ verschoben");
});

test("opened from the search, a folder that is gone offers no other try, only the way to the top", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.goto("/search?q=hello");
  const error = {
    kind: "not_found",
    code: "not_found",
    message: "Die Datei oder der Ordner existiert nicht.",
  };
  await page.route(LISTINGS, (route) => route.fulfill({ status: 404, json: { error } }));
  await rowAction(page, "hello.docx", "Verschieben");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(error.message);
  await expect(page.getByRole("button", { name: "Noch einmal" })).toHaveCount(0);
  await page.unroute(LISTINGS);
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Meine Dateien");
  await expect(here(page)).toBeEnabled();
});

/**
 * Was geschieht, wenn der Dialog vor der Antwort fort ist oder der Eintrag, um den es geht (#429). Die Liste zeigt
 * „eins.docx“, „hello.docx“ und „zwei.docx“; der Fokus soll von hello.docx zu zwei.docx.
 */
const openThree = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  for (const name of ["eins.docx", "zwei.docx"]) {
    await upload(page, "test-files/hello.docx", "hello.docx");
    const id = await row(page, "hello.docx").getAttribute("data-id");
    expect((await page.request.patch(`/api/nodes/${id}`, { data: { name } })).ok()).toBe(true);
    await page.reload();
    await expect(row(page, name)).toBeVisible();
  }
  await upload(page, "test-files/hello.docx", "hello.docx");
  await createFolder(page, "Ablage");
  return `${await row(page, "hello.docx").getAttribute("data-id")}`;
};

/** Wie in einem anderen Tab endgültig gelöscht. */
const deleteElsewhere = async (page: Page, id: string) => {
  expect((await page.request.post(`/api/nodes/${id}/trash`)).ok()).toBe(true);
  expect((await page.request.delete(`/api/nodes/${id}`)).ok()).toBe(true);
};

const GONE = "Die Datei oder der Ordner existiert nicht.";
for (const { action, says, act } of [
  {
    action: "Verschieben",
    says: `„hello.docx“ nicht verschoben: ${GONE}`,
    act: async (page: Page) => {
      await here(page).click();
    },
  },
  {
    action: "Umbenennen",
    says: `„hello.docx“ nicht umbenannt: ${GONE}`,
    act: async (page: Page) => {
      await page.getByLabel("Neuer Name").fill("anders.docx");
      await press(page, "Umbenennen");
    },
  },
  { action: "Kopie erstellen", says: `Kopie von „hello.docx“ fehlgeschlagen: ${GONE}`, act: async () => {} },
])
  test(`„${action}“ of an entry that is gone says so above the list, and the focus goes on`, async ({
    page,
  }, testInfo) => {
    const id = await openThree(page, testInfo);
    if (action === "Kopie erstellen") {
      await rowMenuButton(page, "hello.docx").click();
      await deleteElsewhere(page, id);
      await page.getByRole("menuitem", { name: action }).click();
    } else {
      await rowAction(page, "hello.docx", action);
      if (action === "Verschieben") {
        await press(page, "Ordner Ablage öffnen");
        await expect(here(page)).toBeEnabled();
      }
      await deleteElsewhere(page, id);
      await act(page);
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveText(new RegExp(`^${says}`));
    await expect(row(page, "hello.docx")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "zwei.docx", exact: true })).toBeFocused();
  });

for (const action of ["Verschieben", "Umbenennen"])
  for (const outcome of ["fails", "works"] as const)
    test(`„${action}“ that ${outcome} after “Abbrechen” touches no other dialog and is not silent`, async ({
      page,
    }, testInfo) => {
      await openThree(page, testInfo);
      const held: Route[] = [];
      await page.route("**/api/nodes/*", (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        held.push(route);
      });
      // Aus der Suche: Dort bleibt die Zeile auch nach dem Verschieben, und mit ihr ihr Dialog.
      await page.goto("/search?q=hello");
      await rowAction(page, "hello.docx", action);
      if (action === "Verschieben") {
        const up = page.getByRole("button", { name: "Eine Ebene höher" });
        await expect(up).toBeEnabled();
        await up.click();
        await here(page).click();
      } else {
        await page.getByLabel("Neuer Name").fill("hello neu.docx");
        await press(page, "Umbenennen");
      }
      await expect.poll(() => held.length).toBe(1);
      await press(page, "Abbrechen");
      await rowAction(page, "hello.docx", "Versionen");
      const other = page.getByRole("dialog", { name: "Versionen von hello.docx" });
      await expect(other).toBeVisible();
      const answered =
        outcome === "fails" ? page.waitForEvent("requestfailed") : page.waitForEvent("requestfinished");
      await (outcome === "fails" ? held[0]?.abort("connectionrefused") : held[0]?.continue());
      await answered;
      await page.waitForTimeout(700);
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      await page.keyboard.press("Escape");
      const verb = action === "Verschieben" ? "verschoben" : "umbenannt";
      if (outcome === "fails")
        await expect(page.getByRole("alert")).toHaveText(
          new RegExp(`^${NO_ANSWER} „hello.docx“ ist vielleicht schon ${verb}\\.`),
        );
      else await expect(page.getByRole("alert")).toHaveCount(0);
    });

/** Was im Ordner etwas Neues anlegt: der Weg zum Dialog, das Feld für den Namen, der Knopf und die Adresse. */
const CREATING = [
  {
    what: "a new folder",
    open: (page: Page) => press(page, "Neuer Ordner"),
    field: "Name des Ordners",
    confirm: "Anlegen",
    url: "**/api/folders",
  },
  {
    what: "a new note",
    open: async (page: Page) => {
      await press(page, "Neu");
      await page.getByRole("menuitem", { name: "Notiz (Markdown)" }).click();
    },
    field: "Name der Notiz",
    confirm: "Anlegen und öffnen",
    url: "**/api/files/blank",
  },
  {
    what: "a file from a template",
    open: async (page: Page) => {
      await press(page, "Neu");
      await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
      await page.getByRole("dialog").getByRole("radio").first().check({ force: true });
    },
    field: "Name der neuen Datei",
    confirm: "Anlegen und öffnen",
    url: "**/api/files",
  },
];
for (const { what, open, field, confirm, url } of CREATING)
  for (const outcome of ["fails", "works"] as const)
    test(`${what} that ${outcome} after “Abbrechen” is not silent and opens nothing`, async ({
      page,
    }, testInfo) => {
      await openOwnFolder(page, testInfo);
      const folder = page.url();
      const held: Route[] = [];
      await page.route(url, (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        held.push(route);
      });
      const send = async () => {
        await open(page);
        await page.getByLabel(field).fill("Entwurf");
        await press(page, confirm);
      };
      if (outcome === "works") {
        // Eine ältere Meldung, die danach nicht mehr gilt.
        await send();
        await expect.poll(() => held.length).toBe(1);
        await press(page, "Abbrechen");
        await held.pop()?.abort("connectionrefused");
        await expect(page.getByRole("alert")).toBeVisible();
      }
      await send();
      await expect.poll(() => held.length).toBe(1);
      await press(page, "Abbrechen");
      // Ein anderer Dialog, den die späte Antwort nicht anfassen darf.
      await press(page, "Neuer Ordner");
      const other = page.getByLabel("Name des Ordners");
      await other.fill("Ablage");
      if (outcome === "works") {
        await held[0]?.continue();
        await expect(page.locator("tr[data-node]").filter({ hasText: "Entwurf" })).toHaveCount(1);
        await page.waitForTimeout(700);
        expect(page.url()).toBe(folder);
        await expect(other).toHaveValue("Ablage");
        await expect(page.getByRole("alert")).toHaveCount(0);
        return;
      }
      await held[0]?.abort("connectionrefused");
      const alert = page.locator("section").getByRole("alert");
      await expect(alert).toHaveText(
        new RegExp(`^${NO_ANSWER} „Entwurf[^“]*“ ist vielleicht schon angelegt\\.`),
      );
      await expect(other).toHaveValue("Ablage");
      await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
      // Gelingt danach etwas, gilt die alte Meldung nicht mehr.
      await page.unroute(url);
      await press(page, "Anlegen");
      await expect(row(page, "Ablage")).toBeVisible();
      await expect(alert).toHaveCount(0);
      // Und der eigene Dialog beginnt von vorn.
      await open(page);
      await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
      await expect(page.getByLabel(field)).toBeEnabled();
    });

test("a file from an own template does not take away a failure that came while the template was loading", async ({
  page,
}, testInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await createFolder(page, "Vorlagen");
  await page.getByRole("link", { name: "Vorlagen", exact: true }).click();
  await upload(page, "test-files/hello.docx", "hello.docx");
  await page.getByRole("navigation", { name: "Pfad" }).getByRole("link", { name: "Meine Dateien" }).click();
  const folders: Route[] = [];
  await page.route("**/api/folders", (route) => {
    folders.push(route);
  });
  const contents: Route[] = [];
  await page.route("**/api/files/*/content*", (route) => {
    contents.push(route);
  });
  await press(page, "Neuer Ordner");
  await page.getByLabel("Name des Ordners").fill("Belege");
  await press(page, "Anlegen");
  await expect.poll(() => folders.length).toBe(1);
  await press(page, "Abbrechen");
  await press(page, "Neu");
  await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
  await page.getByRole("radio", { name: /^hello/ }).check({ force: true });
  await page.getByLabel("Name der neuen Datei").fill("Entwurf");
  await press(page, "Anlegen und öffnen");
  await expect.poll(() => contents.length).toBe(1);
  await press(page, "Abbrechen");
  // Erst jetzt scheitert der Ordner: nach dem Absenden der Vorlage, aber bevor deren Datei hinausgeht.
  await folders[0]?.abort("connectionrefused");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("„Belege“ ist vielleicht schon angelegt.");
  await contents[0]?.continue();
  await expect(row(page, "Entwurf.docx")).toBeVisible();
  // Weg wäre sie mit der Antwort, also vor der neuen Zeile.
  await expect(alert).toContainText("„Belege“ ist vielleicht schon angelegt.", { timeout: 2_000 });
});

for (const how of ["could not even be loaded", "loaded, but whose copy found no network"])
  test(`a file from an own template that ${how} is not called perhaps created`, async ({
    page,
  }, testInfo) => {
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await createFolder(page, "Vorlagen");
    await page.getByRole("link", { name: "Vorlagen", exact: true }).click();
    await upload(page, "test-files/hello.docx", "hello.docx");
    await page.getByRole("navigation", { name: "Pfad" }).getByRole("link", { name: "Meine Dateien" }).click();
    const contents: Route[] = [];
    await page.route("**/api/files/*/content*", (route) => {
      contents.push(route);
    });
    await press(page, "Neu");
    await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
    await page.getByRole("radio", { name: /^hello/ }).check({ force: true });
    await page.getByLabel("Name der neuen Datei").fill("Entwurf");
    await press(page, "Anlegen und öffnen");
    await expect.poll(() => contents.length).toBe(1);
    await press(page, "Abbrechen");
    if (how === "could not even be loaded") await contents[0]?.abort("connectionreset");
    else {
      await page.route("**/api/files", (route) => route.abort("internetdisconnected"));
      await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
      await contents[0]?.continue();
    }
    await expect(page.getByRole("alert")).toContainText(`„Entwurf.docx“ nicht angelegt: ${UNREACHABLE}`);
  });

test("a new folder closes its dialog at once, even if the list cannot be loaded again", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await press(page, "Neuer Ordner");
  await page.getByLabel("Name des Ordners").fill("Ablage");
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Anlegen");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 2_000 });
});

test("a new document opens at once, even if the list cannot be loaded again", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await press(page, "Neu");
  await page.getByRole("menuitem", { name: "Notiz (Markdown)" }).click();
  await page.getByLabel("Name der Notiz").fill("Merkzettel");
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Anlegen und öffnen");
  await expect(page).toHaveURL(/\/edit\//, { timeout: 4_000 });
});

test("a file from a template opens at once, even if the list cannot be loaded again", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await CREATING[2]?.open(page);
  await page.getByLabel("Name der neuen Datei").fill("Entwurf");
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Anlegen und öffnen");
  await expect(page).toHaveURL(/\/edit\//, { timeout: 4_000 });
});

test("opened from the search, every level up is a step, although no folder loads any more", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await press(page, "Ordner Belege öffnen");
  await expect(here(page)).toBeEnabled();
  await here(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/search?q=hello");
  await rowAction(page, "hello.docx", "Verschieben");
  await expect(target(page)).toHaveText("Belege");
  await page.route(LISTINGS, () => {});
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Ablage");
  await press(page, "Eine Ebene höher");
  await expect(target(page)).not.toHaveText(/Ablage|Meine Dateien|Dieser Ordner/);
  await press(page, "Eine Ebene höher");
  await expect(target(page)).toHaveText("Meine Dateien");
});

test("renaming again right away keeps what is typed when the new list comes", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  await rowAction(page, "hello.docx", "Umbenennen");
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(LISTINGS, async (route) => {
    await answered;
    await route.continue();
  });
  const name = page.getByLabel("Neuer Name");
  await name.fill("erst.docx");
  await press(page, "Umbenennen");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await rowAction(page, "hello.docx", "Umbenennen");
  await name.fill("dann");
  answer();
  await expect(page.locator('tr[data-node="erst.docx"]')).toHaveCount(1);
  await expect(name).toHaveValue("dann");
});

test("restoring a version that ends after its dialog was closed leaves another dialog alone", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  const saved = await page.request.put(`/api/files/${id}/content`, { data: Buffer.from("neu") });
  expect(saved.ok()).toBe(true);
  await page.reload();
  const held: Route[] = [];
  await page.route("**/restore", (route) => {
    held.push(route);
  });
  await rowAction(page, "hello.docx", "Versionen");
  await press(page, "Version 1 wiederherstellen");
  await expect.poll(() => held.length).toBe(1);
  await page.keyboard.press("Escape");
  await rowAction(page, "hello.docx", "Umbenennen");
  await page.getByLabel("Neuer Name").fill("halb getippt");
  const restored = page.waitForResponse("**/restore");
  await held[0]?.continue();
  await restored;
  await page.waitForTimeout(1_000);
  await expect(page.getByLabel("Neuer Name")).toHaveValue("halb getippt");
});

test("a known folder that loads again by itself leaves the focus on the button", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await press(page, "Eine Ebene höher");
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await here(page).focus();
  // Nach 10 s gilt die Liste als alt (staleTime), dann lädt sie, sobald man ins Fenster zurückkommt.
  await page.waitForTimeout(10_500);
  await page.route(LISTINGS, async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.continue();
  });
  const moves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH") moves.push(request.url());
  });
  const reloaded = page.waitForResponse(LISTINGS);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  // Solange der Name noch der alte sein kann, verschiebt auch Enter nicht.
  await expect(here(page)).toBeDisabled();
  await page.keyboard.press("Enter");
  await reloaded;
  await expect(here(page)).toBeEnabled();
  await expect(here(page)).toBeFocused({ timeout: 2_000 });
  expect(moves).toEqual([]);
});

test("opened from the search, a folder that loads once the network is back leaves the focus in the dialog", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await here(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/search?q=hello");
  await expect(row(page, "hello.docx")).toBeVisible();
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await rowAction(page, "hello.docx", "Verschieben");
  const up = page.getByRole("button", { name: "Eine Ebene höher" });
  await expect(up).toBeEnabled();
  await up.focus();
  await page.route(LISTINGS, async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.continue();
  });
  await page.context().setOffline(false);
  await expect(target(page)).toHaveText("Ablage");
  await expect(up).toBeEnabled();
  expect(await focusInDialog(page)).toBeTruthy();
});

test("a folder that loads by itself leaves the focus where it is, unless it was on “Noch einmal”", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.route(LISTINGS, (route) => route.abort("connectionrefused"));
  await press(page, "Ordner Ablage öffnen");
  await expect(page.getByRole("button", { name: "Noch einmal" })).toBeVisible();
  const cancel = page.getByRole("button", { name: "Abbrechen" });
  await cancel.focus();
  await page.unroute(LISTINGS);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("button", { name: "Ordner Belege öffnen" })).toBeVisible();
  await expect(cancel).toBeFocused({ timeout: 2_000 });
});

test("a refusal for one folder does not take back that a move to another may have worked", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  // Aus der Suche: Dort bleibt die Zeile, auch wenn der Eintrag verschoben ist.
  await page.goto("/search?q=hello");
  await rowAction(page, "hello.docx", "Verschieben");
  await press(page, "Eine Ebene höher");
  await expect(here(page)).toBeEnabled();
  let tries = 0;
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    tries++;
    if (tries === 1) return route.abort("connectionreset");
    return route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  await here(page).click();
  const inDialog = page.getByRole("dialog").getByRole("alert");
  await expect(inDialog).toHaveText(`${NO_ANSWER} „hello.docx“ ist vielleicht schon verschoben.`);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Ordner .* öffnen$/ })
    .first()
    .click();
  await press(page, "Ordner Ablage öffnen");
  await expect(here(page)).toBeEnabled();
  await here(page).click();
  await expect(inDialog).toHaveText("Nicht verschoben: Gestört.");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("„hello.docx“ ist vielleicht schon verschoben.");
});

test("a refusal for the second of two folders leaves open what became of the first", async ({
  page,
}, testInfo) => {
  await openDialog(page, testInfo);
  await page.goto("/search?q=hello");
  await rowAction(page, "hello.docx", "Verschieben");
  await expect(page.getByRole("button", { name: "Ordner Ablage öffnen" })).toBeVisible();
  let tries = 0;
  await page.route("**/api/nodes/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    tries++;
    if (tries < 3) return route.abort("connectionreset");
    return route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });
  });
  const inDialog = page.getByRole("dialog").getByRole("alert");
  for (const folder of ["Ablage", "Belege"]) {
    await press(page, `Ordner ${folder} öffnen`);
    await expect(here(page)).toBeEnabled();
    await here(page).click();
    await expect(inDialog).toHaveText(`${NO_ANSWER} „hello.docx“ ist vielleicht schon verschoben.`);
  }
  await here(page).click();
  await expect(inDialog).toHaveText("Nicht verschoben: Gestört.");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("„hello.docx“ ist vielleicht schon verschoben.");
});
