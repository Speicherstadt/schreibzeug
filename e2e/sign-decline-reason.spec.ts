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

/** So viele Zeilen, wie die Zahl sagt. */
const lines = (count: number) => Array.from({ length: count }, (_, index) => `Zeile ${index + 1}`).join("\n");

test("a reason is a stop for the keyboard only where there is something to scroll", async ({
  page,
}, testInfo) => {
  const reason = await openReason(page, testInfo, lines(11));
  await expect(reason).toHaveAttribute("tabindex", "0");
  const hidden = await reason.evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(hidden).toBeGreaterThan(0);
});

test("each line of a reason starts on the side its own language starts on", async ({ page }, testInfo) => {
  const reason = await openReason(page, testInfo, "השם שגוי\nPlease fix (a).");
  const gaps = await reason.evaluate((element) => {
    const text = element.firstChild as Text;
    const area = element.getBoundingClientRect();
    const end = text.data.indexOf("\n");
    return [
      [0, end],
      [end + 1, text.data.length],
    ].map(([from, to]) => {
      const range = document.createRange();
      range.setStart(text, from as number);
      range.setEnd(text, to as number);
      const line = range.getBoundingClientRect();
      return { left: Math.round(line.left - area.left), right: Math.round(area.right - line.right) };
    });
  });
  expect(gaps[0]?.right).toBe(0);
  expect(gaps[0]?.left).toBeGreaterThan(100);
  expect(gaps[1]?.left).toBe(0);
  expect(gaps[1]?.right).toBeGreaterThan(100);
});
