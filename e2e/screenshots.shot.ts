/**
 * The pictures in docs/screenshots, light and dark: `bun run screenshots`, in CI by hand with
 * Actions → Update screenshots. The server is seeded with the same folders and files every run and
 * their dates are pinned, as is the browser's clock, so an unchanged page gives an unchanged picture.
 */
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { collectErrors, expectEditorReady, row, withoutSpellCheck } from "./app";
import { runSql } from "./database";
import { PICTURE_LANGUAGE, ui } from "./ui-text";

/**
 * Ahead of the real date: the server checks the invitation's expiry (NOW + 7 days) against its own
 * clock, which no picture can fix, and hides an expired one.
 */
const NOW = new Date("2030-10-23T16:00:00+02:00");
const docs = join(import.meta.dirname, "../docs");
/** What the German pages of the website link to (docs/de/*.md): only that is kept in German. */
const germanPictures = new Set(
  readdirSync(join(docs, "de")).flatMap((page) =>
    [...readFileSync(join(docs, "de", page), "utf8").matchAll(/screenshots\/de\/([\w-]+)\.png/g)].map(
      ([, name]) => name,
    ),
  ),
);
/** Where this run keeps the picture; undefined: not in this language. */
const out = (name: string) => {
  if (PICTURE_LANGUAGE === "en") return join(docs, "screenshots", `${name}.png`);
  return germanPictures.has(name) ? join(docs, "screenshots/de", `${name}.png`) : undefined;
};
const testFile = (name: string) => readFile(join(import.meta.dirname, "../test-files", name));

const LETTER = "Angebot Lagerverwaltung.docx";
const PRICES = "Preisliste Hardware.xlsx";
const TALK = "Projektstart Lagerverwaltung.pptx";
const FORM = "Auftragsformular.pdf";
const NOTE = "Projektnotizen Lager.md";

/** What "My files" holds, with how long before NOW each was last changed. */
const FOLDERS = [
  { name: "Angebote 2026", ago: { days: 1, hours: 3 } },
  { name: "Projekte", ago: { days: 6 } },
  { name: "Rechnungen", ago: { days: 30 } },
];
const DOCUMENTS = [
  { name: LETTER, file: "angebot.docx", ago: { minutes: 12 } },
  { name: "Protokoll Kick-off.docx", file: "hello.docx", ago: { hours: 4, minutes: 40 } },
  { name: "Wartungsvertrag Entwurf.docx", file: "hello.docx", ago: { days: 3 } },
  { name: PRICES, file: "preise.xlsx", ago: { hours: 1, minutes: 5 } },
  { name: TALK, file: "vortrag.pptx", ago: { days: 1, hours: 6 } },
  { name: FORM, file: "formular.pdf", ago: { days: 2, hours: 2 } },
  { name: NOTE, file: "notiz.md", ago: { hours: 2, minutes: 30 } },
];

type Ago = { days?: number; hours?: number; minutes?: number };
const before = ({ days = 0, hours = 0, minutes = 0 }: Ago) =>
  new Date(NOW.getTime() - ((days * 24 + hours) * 60 + minutes) * 60_000);

const seed = async (api: APIRequestContext) => {
  for (const { name } of FOLDERS) {
    expect((await api.post("/api/folders", { data: { parentId: null, name } })).ok()).toBe(true);
  }
  for (const { name, file } of DOCUMENTS) {
    const buffer = await testFile(file);
    const mimeType =
      {
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        pdf: "application/pdf",
        md: "text/markdown",
      }[name.slice(name.lastIndexOf(".") + 1)] ?? "application/octet-stream";
    expect((await api.post("/api/files", { multipart: { file: { name, mimeType, buffer } } })).ok()).toBe(
      true,
    );
  }
  // The server stamps nodes with the time of the run; the pictures need the same dates every time.
  runSql(
    [...FOLDERS, ...DOCUMENTS].map(({ name, ago }) => {
      const at = before(ago).getTime();
      return {
        sql: "update nodes set created_at = ?, updated_at = ? where name = ?",
        params: [at, at, name],
      };
    }),
  );
};

/** The account the pictures show. */
const ACCOUNT = { name: "Anna Berger", email: "anna.berger@example.org", password: "geheim-genug" };
/** Someone Anna shares a folder with. */
const COLLEAGUE = { name: "Ben Krämer", email: "ben.kraemer@example.org", password: "geheim-genug" };
const SHARED = "Projekte";
const INVITE_TOKEN = "k7Rf2mQ9vXcL4tYh8NpZ3sBw6dGj1aEu";

/** Shares SHARED with the colleague, who gets an account of their own first. */
const shareWithColleague = async (api: APIRequestContext, newContext: () => Promise<APIRequestContext>) => {
  const colleague = await newContext();
  expect((await colleague.post("/api/auth/sign-up/email", { data: COLLEAGUE })).ok()).toBe(true);
  await colleague.dispose();
  const root = (await (await api.get("/api/nodes?parent=root")).json()) as {
    children: { id: string; name: string }[];
  };
  const folder = root.children.find((node) => node.name === SHARED);
  if (!folder) throw new Error(`No folder ${SHARED}.`);
  const shared = await api.put(`/api/nodes/${folder.id}/shares`, {
    data: { email: COLLEAGUE.email, role: "edit" },
  });
  expect(shared.ok()).toBe(true);
  // A link to the same folder, with a token and dates that are the same every run.
  const invite = await api.post(`/api/nodes/${folder.id}/invites`, { data: { role: "view", days: 7 } });
  expect(invite.ok()).toBe(true);
  const created = before({ hours: 2 }).getTime();
  runSql([
    {
      sql: "update invites set token = ?, created_at = ?, expires_at = ?",
      params: [INVITE_TOKEN, created, created + 7 * 24 * 60 * 60 * 1000],
    },
  ]);
};

const SIGN_TOKEN = "Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV";
const SECOND_TOKEN = "Zx8cV4bN6mQ2wE9rT1yU5iO3pA7sD0fG";

/** Anna asks Clara Diehl, then Dora Engel, to sign the order form in turn, with links the same every run. */
const requestSignature = async (api: APIRequestContext) => {
  const root = (await (await api.get("/api/nodes?parent=root")).json()) as {
    children: { id: string; name: string; version: number | null }[];
  };
  const form = root.children.find((node) => node.name === FORM);
  if (!form) throw new Error(`No file ${FORM}.`);
  const created = await api.post(`/api/files/${form.id}/signature-requests`, {
    data: {
      version: form.version,
      days: 7,
      ordered: true,
      signers: [
        {
          name: "Clara Diehl",
          email: "clara.diehl@example.org",
          fields: [{ page: 0, x: 0.55, y: 0.8, width: 0.3, height: 0.06 }],
        },
        {
          name: "Dora Engel",
          email: "dora.engel@example.org",
          fields: [{ page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.06 }],
        },
      ],
    },
  });
  expect(created.ok()).toBe(true);
  const at = before({ hours: 1 }).getTime();
  runSql([
    { sql: "update signature_signers set token = ? where position = 0", params: [SIGN_TOKEN] },
    { sql: "update signature_signers set token = ? where position = 1", params: [SECOND_TOKEN] },
    {
      sql: "update signature_requests set created_at = ?, expires_at = ?",
      params: [at, at + 7 * 24 * 60 * 60 * 1000],
    },
  ]);
};

test.beforeAll(async ({ playwright }, testInfo) => {
  const { baseURL } = testInfo.project.use;
  const newContext = () => playwright.request.newContext(baseURL ? { baseURL } : {});
  const api = await newContext();
  expect((await api.post("/api/auth/sign-up/email", { data: ACCOUNT })).ok()).toBe(true);
  await seed(api);
  await shareWithColleague(api, newContext);
  await requestSignature(api);
  await api.dispose();
});

// Every picture but the sign-in page shows Anna's files.
test.beforeEach(async ({ page }, testInfo) => {
  await withoutSpellCheck(page);
  // The drive is the runner's, its free room different every run: the same drive in every picture.
  await page.route("**/api/storage", async (route) => {
    const response = await route.fetch();
    const json = { ...(await response.json()), disk: { free: 60 * 1024 ** 3, total: 100 * 1024 ** 3 } };
    await route.fulfill({ response, json });
  });
  // The sign-in, the invitation and the signing page are what someone without a session sees.
  if (["login", "invitation", "signing"].includes(testInfo.title)) return;
  const { email, password } = ACCOUNT;
  expect((await page.request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
});

/**
 * Fixes the time in the app's window only. The comment's time comes from Date.now there, but the
 * engine in its frame stops drawing under a frozen clock (page.clock applies to every frame).
 */
const fixAppTime = (page: Page, now: Date) =>
  page.addInitScript((fixed) => {
    if (window !== window.top) return;
    Date.now = () => fixed;
    window.Date = new Proxy(Date, {
      construct: (RealDate, args: [] | [number]) =>
        args.length === 0 ? new RealDate(fixed) : new RealDate(...args),
    });
  }, now.getTime());

const schemes = ["light", "dark"] as const;

const shoot = async (page: Page, name: string, scheme: (typeof schemes)[number], fullPage = false) => {
  const path = out(`${name}-${scheme}`);
  if (path) await page.screenshot({ path, fullPage, animations: "disabled", caret: "hide" });
};

for (const scheme of schemes) {
  test.describe(`${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("login", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: ui("login_page_sign_in") })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await shoot(page, "login", scheme);
    });

    test("files", async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.goto("/");
      await expect(row(page, LETTER)).toBeVisible();
      // The room on the drive is the runner's, not the seed's; every run must show the same.
      await expect(page.getByTestId("storage-meter")).toContainText(
        ui("storage_meter_free", { free: "60 GB" }),
      );
      await page.evaluate(() => document.fonts.ready);
      await shoot(page, "files", scheme);
    });

    test("new document", async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.goto("/");
      await expect(row(page, LETTER)).toBeVisible();
      await page.getByRole("button", { name: ui("common_new"), exact: true }).click();
      await page.getByRole("menuitem", { name: ui("new_files_document") }).click();
      await expect(page.getByLabel(ui("new_files_document_label"))).toBeFocused();
      await shoot(page, "new-document", scheme);
    });

    test("share", async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.goto("/");
      await page.getByRole("button", { name: ui("node_actions_share", { name: SHARED }) }).click();
      await expect(page.getByRole("dialog").locator(`[data-share="${COLLEAGUE.email}"]`)).toBeVisible();
      await expect(page.getByRole("dialog").locator(`[data-invite="${INVITE_TOKEN}"]`)).toBeVisible();
      await page.getByRole("dialog").getByLabel(ui("share_dialog_email")).blur();
      await page.evaluate(() => document.fonts.ready);
      await shoot(page, "share", scheme);
    });

    test("invitation", async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.goto(`/invite/${INVITE_TOKEN}`);
      await expect(page.getByTestId("invitation")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await shoot(page, "invitation", scheme);
    });

    test("signing", async ({ page }) => {
      // Not page.clock: the engine shows the PDF and stops drawing under a frozen clock.
      await fixAppTime(page, NOW);
      await page.goto(`/sign/${SIGN_TOKEN}`);
      await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
        timeout: 90_000,
      });
      // As in the editor: the engine draws its pages after "ready".
      await page.waitForTimeout(2_000);
      await shoot(page, "signing", scheme);
    });

    test("signing-phone", async ({ page }) => {
      // #193: The same page on a phone; the whole page, so the PDF below the text shows at its height.
      await page.setViewportSize({ width: 390, height: 844 });
      await fixAppTime(page, NOW);
      await page.goto(`/sign/${SIGN_TOKEN}`);
      await expect(page.getByTestId("signing-document")).toHaveAttribute("data-status", "ready", {
        timeout: 90_000,
      });
      await page.waitForTimeout(2_000);
      await shoot(page, "signing-phone", scheme, true);
    });

    test("editor", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto("/");
      await page.getByRole("link", { name: LETTER, exact: true }).click();
      await expectEditorReady(page, errors);
      // The engine draws on a canvas after "ready" and loads its fonts one by one; there is no event
      // for "all pages drawn", so give it a moment.
      await page.waitForTimeout(2_000);
      await shoot(page, "editor", scheme);
    });

    test("spreadsheet", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto("/");
      await page.getByRole("link", { name: PRICES, exact: true }).click();
      await expectEditorReady(page, errors);
      // The total, so the formula bar shows a formula.
      const nameBox = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
      await nameBox.fill("D5");
      await nameBox.press("Enter");
      await page.waitForTimeout(2_000);
      await shoot(page, "spreadsheet", scheme);
    });

    test("presentation", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto("/");
      await page.getByRole("link", { name: TALK, exact: true }).click();
      await expectEditorReady(page, errors);
      await page.waitForTimeout(2_000);
      await shoot(page, "presentation", scheme);
    });

    test("signature-request", async ({ page }) => {
      const errors = collectErrors(page);
      await fixAppTime(page, NOW);
      await page.goto("/");
      await page.getByRole("link", { name: FORM, exact: true }).click();
      await expectEditorReady(page, errors);
      await page
        .getByRole("menubar")
        .getByRole("menuitem", { name: ui("pdf_menus_annotate"), exact: true })
        .click();
      await page.getByRole("menuitem", { name: ui("pdf_menus_request_signatures") }).click();
      // The request Anna made for Clara and Dora in turn (requestSignature above), with the links to pass on.
      await expect(page.getByTestId("signature-request")).toHaveCount(1);
      await page.waitForTimeout(1_000);
      await shoot(page, "signature-request", scheme);
    });

    test("pdf", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto("/");
      await page.getByRole("link", { name: FORM, exact: true }).click();
      await expectEditorReady(page, errors);
      await page.waitForTimeout(2_000);
      // The form filled in: the name field, as e2e/pdf.spec.ts finds it on the fitted page.
      const box = await page.getByTestId("engine-frame").boundingBox();
      if (!box) throw new Error("The engine frame is not visible.");
      const scale = (box.width - 180 - 40 - 14) / 595;
      await page.mouse.click(box.x + 200 + 240 * scale, box.y + 20 + (842 - 716) * scale);
      await page.keyboard.type("Anna Berger");
      await page.keyboard.press("Tab");
      await page.keyboard.type("Bühl");
      await page.mouse.click(box.x + 200 + 300 * scale, box.y + 20 + 400 * scale);
      await page.waitForTimeout(1_000);
      await shoot(page, "pdf", scheme);
    });

    test("text", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("link", { name: NOTE, exact: true }).click();
      // The cursor in the heading "Offene Punkte": that line shows its marks, the others not.
      const heading = page.getByTestId("text-editor").locator(".cm-md-h2").first();
      await heading.click();
      await page.keyboard.press("End");
      await page.evaluate(() => document.fonts.ready);
      await shoot(page, "text", scheme);
    });

    test("comments", async ({ page }) => {
      const errors = collectErrors(page);
      await fixAppTime(page, NOW);
      await page.goto("/");
      await page.getByRole("link", { name: LETTER, exact: true }).click();
      await expectEditorReady(page, errors);
      await page.waitForTimeout(2_000);
      // Selects the word "Lagerverwaltung" in the title, where the editor picture shows it.
      await page.getByTestId("engine-frame").dblclick({ position: { x: 440, y: 212 } });
      await page.getByRole("button", { name: ui("toolbar_add_comment") }).click();
      await page
        .getByRole("textbox", { name: ui("comments_panel_on_selection") })
        .fill("Können wir hier den Namen des Kunden ergänzen?");
      await page.getByRole("button", { name: ui("comments_panel_submit"), exact: true }).click();
      await expect(page.getByRole("article")).toHaveCount(1);
      await page.waitForTimeout(1_000);
      await shoot(page, "comments", scheme);
    });
  });
}
