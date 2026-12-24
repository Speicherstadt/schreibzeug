import type { Page } from "@playwright/test";
import { runSql } from "./database";

/** Schritte auf der Seite „Konten“, für admin.spec.ts und account-delete.spec.ts. */

/** Macht das Konto zum Admin; im E2E-Lauf ist das erste Konto irgendein Test. */
export const makeAdmin = (email: string) =>
  runSql([
    {
      sql: `insert into account_status (user_id, role) select id, 'admin' from user where email = ?
            on conflict (user_id) do update set role = 'admin'`,
      params: [email],
    },
  ]);

export const accountsSection = (page: Page) => page.getByRole("region", { name: "Konten" });

export const accountRow = (page: Page, email: string) =>
  accountsSection(page).locator(`li[data-account="${email}"]`);

export const accountMenu = (page: Page, email: string) =>
  accountRow(page, email).getByRole("button", { name: /^Aktionen für/ });

export const choose = async (page: Page, email: string, action: string) => {
  await accountMenu(page, email).click();
  await page.getByRole("menuitem", { name: action }).click();
};
