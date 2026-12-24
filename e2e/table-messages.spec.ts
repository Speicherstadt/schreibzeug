import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { credentialsFor, row, signUp } from "./app";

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
const holdRestore = async (page: Page, id: string | undefined, answer: "server" | "fails") => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/nodes/${id}/restore`, async (route) => {
    await released;
    await (answer === "server"
      ? route.continue()
      : route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } }));
  });
  return release;
};

test.describe("messages of a file list", () => {
  test("a failure in a row far down is in view, and hides no row that has the focus", async ({
    page,
  }, testInfo) => {
    const names = Array.from({ length: 30 }, (_, at) => `Ordner ${String(at + 1).padStart(2, "0")}`);
    const ids = await openTrash(page, testInfo, names);
    (await holdRestore(page, ids["Ordner 01"], "fails"))();
    await restore(page, "Ordner 01").focus();
    await page.keyboard.press("Enter");
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("„Ordner 01“ nicht wiederhergestellt");
    await expect(alert).toBeInViewport({ ratio: 1 });

    // Rückwärts durch die Liste: Was den Fokus bekommt, liegt nie unter der Meldung (WCAG 2.4.11).
    for (let step = 0; step < 50; step += 1) {
      await page.keyboard.press("Shift+Tab");
      const covered = await page.evaluate(() => {
        const focused = document.activeElement?.closest("tbody") && document.activeElement;
        const box = document.querySelector('[role="alert"]')?.getBoundingClientRect();
        return Boolean(focused && box && focused.getBoundingClientRect().top < box.bottom);
      });
      expect(covered, `Schritt ${step}`).toBe(false);
    }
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
