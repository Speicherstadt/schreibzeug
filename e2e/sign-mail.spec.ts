import { join } from "node:path";
import { expect } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { E2E_EMBEDDED_URL } from "./kontext";
import { E2E_MAIL_REFUSES, lettersTo } from "./mail";
import { drawAndFinish, openForm, openRequests } from "./signing";
import { test } from "./test";

/**
 * Schreibzeug verschickt die Links zum Unterschreiben selbst (#751), auf dem Server mit Mailserver (kontext-server.ts),
 * hier außerhalb von Kontexts Frame.
 */
test.use({ baseURL: E2E_EMBEDDED_URL });

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

test("each person with an address gets their link by email, and the requester never sees it", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  const clara = `clara-${Date.now()}@example.org`;
  const dora = `dora-${E2E_MAIL_REFUSES}-${Date.now()}@example.org`;
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await expect(dialog.getByLabel("Links per E-Mail verschicken")).toBeChecked();
  for (const [at, name, email] of [
    [1, "Clara Diehl", clara],
    [2, "Dora Engel", dora],
    [3, "Emil Funk", ""],
  ] as const) {
    if (at > 1) await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
    await dialog.getByLabel(`Name von Person ${at}`).fill(name);
    await dialog.getByLabel(`E-Mail-Adresse von Person ${at}`).fill(email);
    await dialog.getByLabel(`Felder für Person ${at}`).check();
    await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  }
  expect(await violations(page)).toEqual([]);
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/signature-requests") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  const answer = await (await created).text();
  await expect(dialog.getByTestId("signer-mail")).toHaveText([
    "E-Mail verschickt",
    "E-Mail nicht verschickt",
  ]);
  // Nur Emil hat noch einen Link zum Weitergeben.
  await expect(dialog.getByRole("textbox")).toHaveCount(1);
  await expect(dialog.getByLabel("Link für Emil Funk", { exact: true })).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await dialog.getByRole("button", { name: "Erneut senden (E-Mail an Clara Diehl)" }).click();
  await expect.poll(async () => (await lettersTo(clara)).length).toBe(2);
  const [first, second] = await lettersTo(clara);
  expect(first?.subject).toBe("Unterschrift erbeten");
  expect(second?.text).toBe(first?.text);
  const link = new RegExp(`${E2E_EMBEDDED_URL}/sign/(\\S+)`).exec(first?.text ?? "");
  const token = link?.[1] ?? "";
  expect(token).not.toBe("");
  // Weder die Antwort auf das Anlegen noch die Liste noch die Seite nennt Claras Link.
  const listed = await page.request.get("/api/signature-requests");
  for (const seen of [answer, await listed.text(), await page.content()]) expect(seen).not.toContain(token);

  const guest = await (await browser.newContext({ locale: "de-DE" })).newPage();
  await guest.goto(link?.[0] ?? "");
  await expect(guest.getByTestId("signing-stored")).toContainText(
    "ging deine E-Mail-Adresse auch an den Mailserver",
  );
  await drawAndFinish(guest);
  await page.bringToFront();
  await dialog.getByRole("button", { name: "Protokoll" }).click();
  await expect(dialog.getByTestId("signature-request-log")).toContainText(
    "E-Mail mit dem Link vom Mailserver angenommen: Clara Diehl",
  );
  await expect(dialog.getByTestId("signature-request-log")).not.toContainText("angenommen: Dora");
});

test("in order, the next person gets their email once the one before has signed", async ({
  page,
  browser,
}, testInfo) => {
  const [clara, dora] = ["clara", "dora"].map((name) => `${name}-reihe-${Date.now()}@example.org`) as [
    string,
    string,
  ];
  const { dialog, submit } = await openForm(page, testInfo);
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill(clara);
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Dora Engel");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill(dora);
  await dialog.getByLabel("Felder für Person 2").check();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByLabel("Der Reihe nach unterschreiben, Person 1 zuerst").check();
  await submit.click();
  const mails = dialog.getByTestId("signer-mail");
  await expect(mails).toHaveText(["E-Mail verschickt", "bekommt die E-Mail später"]);
  await expect(dialog.getByRole("button", { name: /^Erneut senden/ })).toHaveCount(1);
  expect(await lettersTo(dora)).toEqual([]);

  const guest = await (await browser.newContext({ locale: "de-DE" })).newPage();
  await guest.goto(/http\S+\/sign\/\S+/.exec((await lettersTo(clara))[0]?.text ?? "")?.[0] ?? "");
  await drawAndFinish(guest);
  await expect.poll(async () => (await lettersTo(dora)).length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(mails).toHaveText(["E-Mail verschickt"]);
  await expect(dialog.getByRole("button", { name: "Erneut senden (E-Mail an Dora Engel)" })).toBeVisible();
});
