import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  hold,
  openFileId,
  openOwnFolder,
  pauseTyping,
  row,
  storedDocx,
  typeOn,
} from "./app";
import { violations } from "./axe";

/** The text editor's content, where typing goes. */
const text = (page: Page) => page.getByTestId("text-editor").locator(".cm-content");

const status = (page: Page) => page.getByTestId("editor-status");

/** Waits until the editor says the text is stored. */
const expectSaved = async (page: Page) => {
  await expect(status(page)).toHaveAttribute("data-modified", "false");
  await expect(status(page)).toHaveText("Gespeichert");
};

const stored = async (page: Page, fileId: string) => new TextDecoder().decode(await storedDocx(page, fileId));

/** Uploads a file with these bytes into the open folder and opens it. */
const uploadAndOpen = async (page: Page, name: string, bytes: Uint8Array) => {
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(bytes) });
  await expect(row(page, name)).toBeVisible();
  await page.getByRole("link", { name, exact: true }).click();
  await expect(text(page)).toBeVisible();
};

/** Die Rückfrage zu einem Text, dessen Datei inzwischen jemand gespeichert hat. */
const askedAboutConflict = async (page: Page, testInfo: TestInfo, name = "Geteilt.md") => {
  await openOwnFolder(page, testInfo);
  await uploadAndOpen(page, name, new TextEncoder().encode("Anfang\n"));
  await expect(text(page)).toContainText("Anfang");
  const elsewhere = await page.request.put(`/api/files/${openFileId(page)}/content`, { data: "Von nebenan" });
  expect(elsewhere.ok()).toBe(true);
  await text(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Von hier");
  const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Dazu die Kopie des Textes, auf deren Antwort er wartet. */
const copyOnTheWay = async (page: Page, testInfo: TestInfo, name?: string) => {
  const dialog = await askedAboutConflict(page, testInfo, name);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/files*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await gate.promise;
    await route.continue();
  });
  const isCopy = (method: string, url: string) => method === "POST" && url.includes("/api/files");
  const asked = page.waitForRequest((request) => isCopy(request.method(), request.url()));
  const answered = page.waitForResponse((response) => isCopy(response.request().method(), response.url()));
  await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
  await asked;
  return {
    dialog,
    /** Lässt die Kopie ankommen und wartet, bis die Seite die Antwort hat. */
    answerCopy: async () => {
      gate.resolve();
      expect((await answered).ok()).toBe(true);
    },
  };
};

test.describe("text files", () => {
  test("opens an older version read-only and saves nothing from it", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(page, "Alt.txt", new TextEncoder().encode("erste Fassung"));
    const fileId = openFileId(page);
    expect((await page.request.put(`/api/files/${fileId}/content`, { data: "zweite Fassung" })).ok()).toBe(
      true,
    );

    await page.goto(`/edit/${fileId}?version=1`);
    await expect(page.getByRole("region", { name: "Ältere Version" })).toContainText("Version 1 vom");
    await expect(text(page)).toHaveText("erste Fassung");
    await expect(text(page)).toHaveAttribute("contenteditable", "false");
    await expect(status(page)).toContainText("Nur ansehen");
    expect(await stored(page, fileId)).toBe("zweite Fassung");
  });

  test("a refused save is forgotten once nothing is left to save", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, "Textdatei", "Notiz");
    const error = { kind: "internal", code: "storage_full", message: "voll" };
    await page.route("**/content", (route) =>
      route.request().method() === "PUT" ? route.fulfill({ status: 507, json: { error } }) : route.continue(),
    );
    await text(page).click();
    await page.keyboard.type("a");
    const notice = page.getByTestId("save-notice");
    await expect(notice).toHaveText(/^Nicht gespeichert: /);
    await page.keyboard.press("Backspace");
    await expect(notice).toHaveText("");
    await expect(status(page)).toHaveText("Gespeichert");
  });

  test("a save whose answer got lost counts as saved only once the file holds the text", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFile(page, "Textdatei", "Notiz");
    const lost: string[] = [];
    await page.route("**/content", async (route) => {
      if (route.request().method() !== "PUT" || lost.length > 0) return route.continue();
      lost.push(route.request().postData() ?? "");
      await route.fetch();
      await route.abort();
    });
    await text(page).click();
    const fileId = openFileId(page);
    await page.keyboard.type("a");
    const notice = page.getByTestId("save-notice");
    await expect(notice).toHaveText("Nicht gespeichert: Der Server ist nicht erreichbar.");
    expect(await stored(page, fileId)).toBe("a");
    await page.keyboard.press("Backspace");
    await expect(text(page)).not.toHaveText("a");
    await expect(notice).toHaveText("Nicht gespeichert: Der Server ist nicht erreichbar.");
    await expect(status(page)).toHaveText("Gespeichert", { timeout: 30_000 });
    expect(await stored(page, fileId)).toBe("");
  });

  test("creates a Markdown note, formats it from the toolbar and saves it on its own", async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, "Notiz (Markdown)", "Projektnotizen");
    await expect(page.getByLabel("Dateiname")).toHaveValue("Projektnotizen");
    await expect(page.getByTestId("text-status")).toContainText("UTF-8");
    const fileId = openFileId(page);

    await text(page).click();
    await page.keyboard.type("Offene Punkte");
    await page.getByLabel("Absatzart").selectOption("h2");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Aufgabenliste" }).click();
    await page.keyboard.type("Scanner testen");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Ein ");
    await page.getByRole("button", { name: "Fett" }).click();
    await page.keyboard.type("wichtiger");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type(" Punkt");

    // Saved a few seconds after the last change, without the button.
    await expectSaved(page);
    expect(await stored(page, fileId)).toBe(
      "## Offene Punkte\n- [ ] Scanner testen\n- [ ] Ein **wichtiger** Punkt",
    );
    expect(errors).toEqual([]);

    // The live view shows the heading as one, and the task as a checkbox to tick.
    await page.getByLabel("Dateiname").click();
    await expect(text(page).locator(".cm-md-h2")).toHaveText("Offene Punkte");
    await text(page).getByRole("checkbox").first().check();
    await expectSaved(page);
    expect(await stored(page, fileId)).toContain("- [x] Scanner testen");

    await page.reload();
    await expect(text(page)).toContainText("Scanner testen");
  });

  test("shows the source beside a preview in the split view", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(
      page,
      "Plan.md",
      new TextEncoder().encode("# Plan\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n"),
    );
    await page.getByRole("button", { name: "Geteilt" }).click();
    const preview = page.getByTestId("text-preview");
    await expect(preview.getByRole("heading", { level: 1 })).toHaveText("Plan");
    await expect(preview.getByRole("cell", { name: "2" })).toBeVisible();
    await expect(text(page)).toContainText("# Plan");

    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nNeu dazu");
    await expect(preview).toContainText("Neu dazu");
  });

  test("keeps a Windows text file's encoding and line endings", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    // "Grüße\r\naus Köln\r\n" in Windows-1252
    const original = new Uint8Array([
      0x47, 0x72, 0xfc, 0xdf, 0x65, 0x0d, 0x0a, 0x61, 0x75, 0x73, 0x20, 0x4b, 0xf6, 0x6c, 0x6e, 0x0d, 0x0a,
    ]);
    await uploadAndOpen(page, "Gruß.txt", original);
    const fileId = openFileId(page);
    await expect(page.getByTestId("text-status")).toContainText("Windows-1252");
    await expect(page.getByTestId("text-status")).toContainText("CRLF");

    // Saving without a change writes nothing.
    const saves: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT") saves.push(request.url());
    });
    await text(page).click();
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    // A save would be under way by now; nothing must have gone out.
    await page.waitForTimeout(1_000);
    expect(saves).toEqual([]);
    await expect(
      page.getByRole("toolbar", { name: "Formatierung" }).getByRole("button", { name: "Fett" }),
    ).toHaveCount(0);

    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Tschüß");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expectSaved(page);
    expect([...(await storedDocx(page, fileId))]).toEqual([...original, 0x54, 0x73, 0x63, 0x68, 0xfc, 0xdf]);
  });

  test("a copy that failed leaves no message behind for the next time", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(page, "Geteilt.md", new TextEncoder().encode("Anfang\n"));
    await expect(text(page)).toContainText("Anfang");
    const elsewhere = await page.request.put(`/api/files/${openFileId(page)}/content`, {
      data: "Von nebenan",
    });
    expect(elsewhere.ok()).toBe(true);
    await text(page).click();
    await page.keyboard.type("Von hier");
    const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
    await page.route("**/api/files*", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } })
        : route.fallback(),
    );
    await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Gestört.");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  test("typing on does not answer the question, the keyboard still does (#795)", async ({
    page,
  }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    const address = page.url();
    await expect(dialog).toBeFocused();
    await typeOn(page);
    // Nach einem Blick aufs Blatt geht es weiter.
    await pauseTyping(page);
    await typeOn(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Als Kopie speichern" })).toBeEnabled();
    expect(page.url()).toBe(address);

    await pauseTyping(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(text(page)).toBeFocused();
    await expect(text(page)).toHaveText("AnfangVon hier");

    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toBeFocused();
    await pauseTyping(page);
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Als Kopie speichern" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Dateiname")).toHaveValue("Geteilt (Kopie)");
  });

  test("typing on slowly, as into a sheet, does not answer the question either (#795)", async ({
    page,
  }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    // Länger als die Ruhezeit, wie mit zwei Fingern und einem Blick auf jede Taste.
    for (const key of ["2", "5", "Tab", "2", "5", "Tab", "7", "Enter"]) {
      await page.waitForTimeout(800);
      await page.keyboard.press(key);
    }
    await expect(dialog).toBeFocused();
    await expect(text(page)).toHaveText("AnfangVon hier");

    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Verwerfen und neu laden" })).toBeFocused();
  });

  test("pasting on, as into a sheet, does not answer the question (#795)", async ({ page }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    for (const key of ["Control+v", "Tab", "Control+v", "Enter"]) {
      await page.waitForTimeout(800);
      await page.keyboard.press(key);
    }
    await expect(dialog).toBeFocused();
    await expect(text(page)).toHaveText("AnfangVon hier");
  });

  test("a click in the question leaves the caret in the field it came over", async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(page, "Geteilt.md", new TextEncoder().encode("Anfang\n"));
    const elsewhere = await page.request.put(`/api/files/${openFileId(page)}/content`, {
      data: "Von nebenan",
    });
    expect(elsewhere.ok()).toBe(true);
    await text(page).click();
    await page.keyboard.type("Von hier");
    const name = page.getByLabel("Dateiname");
    await name.click();
    const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
    await dialog.getByRole("paragraph").first().click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(name).toBeFocused();
    // Playwright tippt am Eingabeweg des Systems vorbei: Echte Tasten brauchen die Schreibmarke im Feld.
    expect(
      await name.evaluate((field) => Boolean(document.getSelection()?.anchorNode?.contains(field))),
    ).toBe(true);
  });

  test("the answers to the question are a finger's size on a phone, and large text stays inside them", async ({
    page,
  }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await violations(page, "dialog[open]")).toEqual([]);
    }
    const answers = ["Als Kopie speichern", "Verwerfen und neu laden"].map((name) =>
      dialog.getByRole("button", { name }),
    );
    await page.setViewportSize({ width: 320, height: 640 });
    for (const answer of answers) expect((await answer.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    await page.addStyleTag({ content: "html { font-size: 200% }" });
    for (const answer of answers) {
      // Die Beschriftung selbst: Sie kann über den Kasten des Knopfes hinausragen.
      const room = await answer.evaluate((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const [label, box] = [range.getBoundingClientRect(), button.getBoundingClientRect()];
        return Math.min(label.top - box.top, box.bottom - label.bottom, label.left - box.left);
      });
      expect(room).toBeGreaterThanOrEqual(4);
    }
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  test("the new version replaces the text only once it is there, and a failure says so in the question", async ({
    page,
  }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    await page.route("**/api/files/*/content*", (route) => route.abort());
    const reload = dialog.getByRole("button", { name: "Verwerfen und neu laden" });
    await reload.click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Neue Fassung nicht geladen: Der Server ist nicht erreichbar. Dein Text ist noch da.",
    );
    expect(await violations(page, "dialog[open]")).toEqual([]);
    await expect(reload).toBeFocused();
    await expect(text(page)).toHaveText("AnfangVon hier");

    // Der Text lässt sich weiter als Kopie behalten.
    await page.unroute("**/api/files/*/content*");
    await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(page.getByLabel("Dateiname")).toHaveValue("Geteilt (Kopie)");
    expect(await stored(page, openFileId(page))).toBe("Anfang\nVon hier");
  });

  test("the new version loads at the second try", async ({ page }, testInfo) => {
    const dialog = await askedAboutConflict(page, testInfo);
    await page.route("**/api/files/*/content*", (route) => route.abort(), { times: 1 });
    const reload = dialog.getByRole("button", { name: "Verwerfen und neu laden" });
    await reload.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await reload.click();
    await expect(text(page)).toHaveText("Von nebenan");
    await expect(dialog).toBeHidden();
    await expect(text(page)).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" und hier");
    await expectSaved(page);
    expect(await stored(page, openFileId(page))).toBe("Von nebenan und hier");

    // Ein zweites Mal: Auch danach steht die neue Fassung da.
    await page.request.put(`/api/files/${openFileId(page)}/content`, { data: "Noch neuer" });
    await page.keyboard.type("!");
    await expect(dialog).toBeVisible();
    await reload.click();
    await expect(text(page)).toHaveText("Noch neuer");
  });

  const restoreFirst = async (page: Page) => {
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    await page.getByRole("menuitem", { name: "Versionen" }).click();
    await page.getByRole("button", { name: "Version 1 wiederherstellen" }).click();
  };

  const savedNote = async (page: Page, testInfo: TestInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(page, "Notiz.md", new TextEncoder().encode("Eins\n"));
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Zwei");
    await expectSaved(page);
  };

  test("restoring a version first saves what was just typed", async ({ page }, testInfo) => {
    await savedNote(page, testInfo);
    await page.keyboard.type(" und drei");
    await restoreFirst(page);
    await expect(text(page)).toHaveText("Eins");
    const fileId = openFileId(page);
    expect(await stored(page, fileId)).toBe("Eins\n");
    const before = await page.request.get(`/api/files/${fileId}/content?version=3`);
    expect(await before.text()).toBe("Eins\nZwei und drei");
  });

  test("what is typed while a version is being restored stays, and the question comes", async ({
    page,
  }, testInfo) => {
    await savedNote(page, testInfo);
    const release = await hold(page, "**/versions/1/restore");
    await restoreFirst(page);
    await page.keyboard.press("Escape");
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" und drei");
    const restored = page.waitForResponse((response) => response.url().endsWith("/restore"));
    await release();
    await restored;
    await expect(page.getByRole("dialog", { name: "Inzwischen geändert" })).toBeVisible();
    await expect(text(page)).toHaveText("EinsZwei und drei");
  });

  test("what is typed while the text is saved over the restored version stays", async ({
    page,
  }, testInfo) => {
    await savedNote(page, testInfo);
    await restoreFirst(page);
    await expect(text(page)).toHaveText("Eins");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Noch einmal dieselbe Version: Der Inhalt bleibt gleich, und der Server nimmt ein Speichern darüber an.
    const release = await hold(page, "**/versions/1/restore");
    await restoreFirst(page);
    await page.keyboard.press("Escape");
    await text(page).click();
    await page.keyboard.press("Control+End");
    const gate = Promise.withResolvers<void>();
    const isSaving = Promise.withResolvers<void>();
    await page.route("**/api/files/*/content", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      isSaving.resolve();
      await gate.promise;
      await route.continue();
    });
    await page.keyboard.type("abc");
    await release();
    await isSaving.promise;
    await page.keyboard.type(" def");
    gate.resolve();
    await expectSaved(page);
    await expect(text(page)).toHaveText("Einsabc def");
    expect(await stored(page, openFileId(page))).toBe("Eins\nabc def");
  });

  test("restoring a version without anything open saves nothing before", async ({ page }, testInfo) => {
    await savedNote(page, testInfo);
    const saves: string[] = [];
    page.on("request", (request) => request.method() === "PUT" && saves.push(request.url()));
    await restoreFirst(page);
    await expect(text(page)).toHaveText("Eins");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(saves).toEqual([]);
  });

  test("a version is not restored over text that someone else's save keeps from being saved", async ({
    page,
  }, testInfo) => {
    await savedNote(page, testInfo);
    const fileId = openFileId(page);
    await page.request.put(`/api/files/${fileId}/content`, { data: "Von nebenan" });
    await page.keyboard.type(" und drei");
    const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
    await expect(dialog).toBeVisible();
    await pauseTyping(page);
    await page.keyboard.press("Escape");
    await restoreFirst(page);

    await expect(dialog).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(await stored(page, fileId)).toBe("Von nebenan");
    await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(page.getByLabel("Dateiname")).toHaveValue("Notiz (Kopie)");
    expect(await stored(page, openFileId(page))).toBe("Eins\nZwei und drei");
  });

  test("a version is not restored if what was typed cannot be saved", async ({ page }, testInfo) => {
    await savedNote(page, testInfo);
    await page.route("**/api/files/*/content", (route) =>
      route.request().method() === "PUT" ? route.abort() : route.fallback(),
    );
    await page.keyboard.type(" und drei");
    await restoreFirst(page);
    const versions = page.getByRole("dialog");
    await expect(versions.getByRole("alert")).toHaveText(
      "Nicht wiederhergestellt: Dein Text ließ sich vorher nicht speichern. Unter „Datei“ kannst du ihn herunterladen.",
    );
    await expect(text(page)).toHaveText("EinsZwei und drei");
    expect(await stored(page, openFileId(page))).toBe("Eins\nZwei");

    await page.keyboard.press("Escape");
    await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Herunterladen", exact: true }).click();
    expect(await readFile(await (await download).path(), "utf8")).toBe("Eins\nZwei und drei");
  });

  test("what is typed while a copy is still being saved stays in the editor", async ({ page }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" und danach");
    const original = openFileId(page);
    // Die Live-Region ist vor dem Text da, sonst bleibt ein Screenreader oft stumm.
    const region = page.getByTestId("editor-notices");
    await expect(region).toHaveAttribute("role", "status");
    await expect(region).toBeEmpty();
    await answerCopy();

    await expect(page.getByTestId("editor-notice")).toHaveText(
      "„Geteilt (Kopie).md“ ist angelegt. Deine letzten Änderungen fehlen darin und sind noch nicht gespeichert.",
    );
    expect(openFileId(page)).toBe(original);
    await expect(text(page)).toHaveText("AnfangVon hier und danach");

    // Der Konflikt besteht weiter, und der Dialog sagt noch, was der ersten Kopie fehlt; die nächste enthält
    // alles und öffnet sich wie immer.
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog.getByRole("status")).toContainText("Deine letzten Änderungen fehlen darin");
    await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(page.getByLabel("Dateiname")).toHaveValue("Geteilt (Kopie 2)");
    expect(await stored(page, openFileId(page))).toBe("Anfang\nVon hier und danach");
    expect(await stored(page, original)).toBe("Von nebenan");
  });

  test("a copy that arrives while the question is open again says there what it lacks", async ({
    page,
  }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" und danach");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("status")).toBeEmpty();
    await answerCopy();
    await expect(dialog.getByRole("status")).toHaveText(
      "„Geteilt (Kopie).md“ ist angelegt. Deine letzten Änderungen fehlen darin und sind noch nicht gespeichert.",
    );
    await expect(dialog.getByRole("button", { name: "Als Kopie speichern" })).toBeEnabled();
  });

  test("a copy that arrives during a save opens at once, before anything more is typed", async ({
    page,
  }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    const original = openFileId(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const save = Promise.withResolvers<void>();
    await page.route(`**/api/files/${original}/content`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await save.promise;
      await route.continue();
    });
    const saving = page.waitForRequest((request) => request.method() === "PUT");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await saving;
    await answerCopy();

    // Auf das Speichern wartet der Wechsel nicht, sonst fehlte der Kopie, was bis dahin getippt wird. Die Frist
    // liegt unter den 10 s, nach denen use-leave-after-save.ts niemanden mehr aufhält.
    await expect(page.getByLabel("Dateiname")).toHaveValue("Geteilt (Kopie)", { timeout: 6_000 });
    save.resolve();
    expect(await stored(page, openFileId(page))).toBe("Anfang\nVon hier");
  });

  test("the note goes once the text is again what the copy holds", async ({ page }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("!");
    await answerCopy();
    await expect(page.getByTestId("editor-notice")).toBeVisible();
    const save = page.getByRole("button", { name: "Speichern", exact: true });
    await save.click();
    await expect(dialog).toHaveAccessibleDescription(/Deine letzten Änderungen fehlen darin/);
    await pauseTyping(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Backspace");
    // Auch die Kopfzeile sagt es nicht mehr, obwohl ihre Zeit noch nicht um ist.
    await expect(page.getByTestId("editor-notice")).toBeHidden({ timeout: 5_000 });
    await save.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("status")).toBeEmpty();
  });

  test("the note stays long enough for someone who is typing", async ({ page }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await text(page).click();
    await page.keyboard.type("Danach ");
    await page.clock.install();
    await answerCopy();
    const notice = page.getByTestId("editor-notice");
    await expect(notice).toBeVisible();
    await page.clock.runFor(13_000);
    await expect(notice).toBeVisible();
    await page.clock.runFor(3_000);
    await expect(notice).toBeHidden();
  });

  test("the note about a copy with a long name stays within a phone's width", async ({ page }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(
      page,
      testInfo,
      `${"Mitgliederversammlung_".repeat(4)}.md`,
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await text(page).click();
    await page.keyboard.type("Danach ");
    await page.setViewportSize({ width: 360, height: 760 });
    await answerCopy();
    await expect(page.getByTestId("editor-notice")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  });

  test("a copy saved after the person left the file does not call them back", async ({ page }, testInfo) => {
    const { dialog, answerCopy } = await copyOnTheWay(page, testInfo);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.goBack();
    // Der Text ist nirgends gespeichert, solange die Kopie nicht da ist (leave-dialog.spec.ts).
    await page.getByRole("button", { name: "Ohne Speichern schließen" }).click();
    await expect(row(page, "Geteilt.md")).toBeVisible();
    await answerCopy();
    await expect(row(page, "Geteilt (Kopie).md")).toBeVisible();
    await expect(page).not.toHaveURL(/\/edit\//);
  });

  test("asks before one window's save overwrites another's, and keeps the text as a copy", async ({
    page,
    context,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await uploadAndOpen(page, "Geteilt.md", new TextEncoder().encode("Anfang\n"));
    const fileId = openFileId(page);
    const other = await context.newPage();
    await other.goto(`/edit/${fileId}`);
    await expect(text(other)).toContainText("Anfang");

    await text(other).click();
    await other.keyboard.press("Control+End");
    await other.keyboard.type("Von nebenan");
    await expectSaved(other);

    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Von hier");
    const dialog = page.getByRole("dialog", { name: "Inzwischen geändert" });
    await expect(dialog).toBeVisible();
    expect(await stored(page, fileId)).toBe("Anfang\nVon nebenan");

    await dialog.getByRole("button", { name: "Als Kopie speichern" }).click();
    await expect(page.getByLabel("Dateiname")).toHaveValue("Geteilt (Kopie)");
    expect(await stored(page, openFileId(page))).toBe("Anfang\nVon hier");

    // Back on the original, a save from here; the other window, still on its version, is asked.
    await page.goto(`/edit/${fileId}`);
    await text(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" und mehr");
    await expectSaved(page);
    await text(other).click();
    await other.keyboard.type("?");
    const question = other.getByRole("dialog", { name: "Inzwischen geändert" });
    // Beim Öffnen vorgelesen (#354), und der Fokus steht auf keiner Antwort: Die nächste Taste gäbe sie sonst (#795).
    await expect(question).toHaveAccessibleDescription(
      "Diese Datei wurde gespeichert, nachdem du sie geöffnet hast. Speichern würde diese Änderung überschreiben. Lädst du die neue Fassung, geht dein Text verloren. Behalten kannst du ihn als Kopie.",
    );
    await expect(question).toBeFocused();
    await other.getByRole("button", { name: "Verwerfen und neu laden" }).click();
    await expect(text(other)).toHaveText("AnfangVon nebenan und mehr");
  });
});

test("a note takes a place in the note as the address of a link", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Sprungziel");
  const content = page.getByTestId("text-editor").locator(".cm-content");
  await content.click();
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Link/ }).click();
  const dialog = page.getByRole("dialog", { name: "Link einfügen" });
  await dialog.getByLabel("Adresse").fill("#abschnitt");
  await dialog.getByLabel("Angezeigter Text").fill("Zum Abschnitt");
  await dialog.getByRole("button", { name: "Einfügen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(content).toContainText("Zum Abschnitt");
});
