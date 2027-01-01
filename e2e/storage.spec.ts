import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { credentialsFor, openOwnFolder, signUp, upload } from "./app";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

test.describe("storage", () => {
  test("shows the room on the server beside the files and what they take in the settings", async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await upload(page, helloDocx, "hello.docx");

    const meter = page.getByTestId("storage-meter");
    await expect(meter).toContainText(/KB deine Dateien · .+ frei/);
    await meter.click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Einstellungen");
    const section = page.getByRole("region", { name: "Speicher" });
    await expect(section.getByRole("definition").first()).toContainText("KB");
    await expect(section.getByTestId("disk-free")).toContainText(/frei von/);
    await expect(section.getByRole("meter", { name: "Belegter Platz auf dem Server" })).toBeAttached();
  });

  test("warns once the server has hardly any room left", async ({ page }, testInfo) => {
    // A full drive cannot be made in the test; the answer stands in for one.
    await page.route("**/api/storage", (route) =>
      route.fulfill({
        json: {
          usage: { files: 0, versions: 0, trash: 0 },
          disk: { free: 300 * 1024 ** 2, total: 80 * 1024 ** 3 },
          uploadLimit: 512 * 1024 ** 2,
        },
      }),
    );
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/");
    await expect(page.getByRole("alert")).toContainText("Auf dem Server ist kaum noch Platz: 300 MB frei.");
  });

  test("the bar takes the colour of its level", async ({ page }, testInfo) => {
    const GB = 1024 ** 3;
    const disk = { free: 0, total: 100 * GB };
    await page.route("**/api/storage", (route) =>
      route.fulfill({ json: { usage: { files: 0, versions: 0, trash: 0 }, disk, uploadLimit: 1024 } }),
    );
    await page.emulateMedia({ colorScheme: "light" });
    await signUp(page, credentialsFor(testInfo));
    // --primary, --warning ab 80 % und --danger ab 95 % (docs/internals/files-internals.md, DESIGN.md).
    for (const [free, colour] of [
      [50, "rgb(9, 9, 11)"],
      [13, "rgb(180, 83, 9)"],
      [3, "rgb(185, 28, 28)"],
    ] as const) {
      disk.free = free * GB;
      await page.goto("/settings");
      const bar = page.getByRole("region", { name: "Speicher" }).getByTestId("disk-bar");
      await expect(bar.locator("div")).toHaveCSS("background-color", colour);
    }
  });

  test("the bar can be told from its track in forced colours", async ({ page }, testInfo) => {
    await page.emulateMedia({ forcedColors: "active" });
    await signUp(page, credentialsFor(testInfo));
    await page.goto("/settings");
    const track = page.getByRole("region", { name: "Speicher" }).getByTestId("disk-bar");
    await expect(track).toBeVisible();
    const background = (element: Element) => getComputedStyle(element).backgroundColor;
    expect(await track.locator("div").evaluate(background)).not.toBe(await track.evaluate(background));
    // Ohne Rand wäre nicht zu sehen, wo „voll“ ist.
    await expect(track).toHaveCSS("border-top-style", "solid");
    await expect(track).toHaveCSS("border-top-width", "1px");
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`the track of the bar stays in sight under the mouse (${scheme})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await signUp(page, credentialsFor(testInfo));
      await page.goto("/");
      const meter = page.getByTestId("storage-meter");
      const background = (element: Element) => getComputedStyle(element).backgroundColor;
      const plain = await meter.evaluate(background);
      await meter.hover();
      await expect.poll(() => meter.evaluate(background)).not.toBe(plain);
      expect(await meter.getByTestId("disk-bar").evaluate(background)).not.toBe(
        await meter.evaluate(background),
      );
    });
  }
});
