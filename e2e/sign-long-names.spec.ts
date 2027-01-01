import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { credentialsFor, signUp } from "./app";
import { test } from "./test";

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** Texte, die rechts über den Rand des Fensters ragen. */
const beyond = (page: Page) =>
  page.evaluate(() => {
    const range = document.createRange();
    return [...document.querySelectorAll("p, h1")]
      .filter((text) => {
        range.selectNodeContents(text);
        return range.getBoundingClientRect().right > window.innerWidth;
      })
      .map((text) => text.textContent?.slice(0, 30));
  });

test("long names without a space stay on the page for signing on a phone", async ({ page }, testInfo) => {
  const long = (start: string) => start.padEnd(90, "langername");
  await signUp(page, { ...credentialsFor(testInfo), name: long("Anna") });
  const uploaded = await page.request.post("/api/files", {
    multipart: {
      file: {
        name: `${long("Vertrag")}.pdf`,
        mimeType: "application/pdf",
        buffer: readFileSync(formular),
      },
    },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const fields = [{ page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }];
  const created = await page.request.post(`/api/files/${file.id}/signature-requests`, {
    data: { version: file.version, days: 7, signers: [{ name: long("Clara"), email: "", fields }] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { signers } = (await created.json()) as { signers: [{ token: string }] };
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/sign/${signers[0].token}`);
  await expect(page.getByText(/Du unterschreibst als Clara/)).toBeVisible();
  expect(await beyond(page)).toEqual([]);
  await page.getByRole("button", { name: "Ablehnen …" }).click();
  expect(await beyond(page)).toEqual([]);
  await page.getByRole("dialog").getByRole("button", { name: "Ablehnen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Abgelehnt");
  expect(await beyond(page)).toEqual([]);
});
