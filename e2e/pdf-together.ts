import { writeFile } from "node:fs/promises";
import type { Browser, Page, TestInfo } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openOwnFolder, upload } from "./app";

/** Anna (`page`) und Ben haben dieses PDF offen; `errors` sind die Fehler der Engine bei beiden. */
export const openPdfTogether = async (page: Page, browser: Browser, testInfo: TestInfo, pdf: Uint8Array) => {
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, pdf);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return { ben: ben.page, errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")) };
};
