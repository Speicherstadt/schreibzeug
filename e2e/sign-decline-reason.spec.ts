import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, credentialsFor, expectEditorReady, signUp } from "./app";
import { violations } from "./axe";
import { openRequests, requestOverApi } from "./signing";
import { test } from "./test";

/** Der Grund einer Ablehnung in der Liste des Eigentümers (#730): ein fremder Text, der dort bleibt, wo er hingehört. */
const openReason = async (page: Page, testInfo: TestInfo, reason: string) => {
  await signUp(page, credentialsFor(testInfo));
  const request = await requestOverApi(page);
  const declined = await page.request.post(`/api/sign/${request.signers[0].token}/decline`, {
    data: { reason },
    headers: { origin: testInfo.project.use.baseURL as string },
  });
  expect(declined.status(), await declined.text()).toBe(200);
  const errors = collectErrors(page);
  await page.goto(`/edit/${request.fileId}`);
  await expectEditorReady(page, errors);
  return (await openRequests(page)).getByTestId("decline-reason");
};

test("a reason of many lines scrolls in its own area, also with the keyboard", async ({ page }, testInfo) => {
  const reason = await openReason(page, testInfo, `${"a\n".repeat(240)}Ende`);
  expect((await reason.boundingBox())?.height).toBeLessThanOrEqual(240);
  await page.getByRole("button", { name: "Protokoll" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(reason).toBeFocused();
  await expect(reason).toHaveAccessibleName("Grund der Ablehnung");
  await page.keyboard.press("End");
  await expect.poll(() => reason.evaluate((element) => element.scrollTop)).toBeGreaterThan(1000);
  expect(await violations(page)).toEqual([]);
});

test("a short reason is no stop for the keyboard, and keeps its edge in forced colours", async ({
  page,
}, testInfo) => {
  const reason = await openReason(page, testInfo, "Clara Diehl unterschrieben\nFertig");
  await expect(reason).not.toHaveAttribute("tabindex");
  await page.emulateMedia({ forcedColors: "active" });
  const area = reason.locator("..");
  await expect(area).toHaveCSS("outline-style", "solid");
  await expect(area).toHaveCSS("outline-width", "1px");
});
