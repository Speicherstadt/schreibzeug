import { type AccountRole, managedAccountSchema, meSchema, resetLinkSchema } from "@schreibzeug/files-api";
import { queryOptions } from "@tanstack/react-query";
import { type ApiClient, expectJson, expectOk } from "./client";

export const accountKeys = { me: ["me"] as const, all: ["admin", "accounts"] as const };

/** Wer angemeldet ist, mit Rolle, und für Admins die Konten (apps/server src/accounts/routes.ts). */
export const accountsApi = (api: ApiClient) => ({
  me: () => queryOptions({ queryKey: accountKeys.me, queryFn: () => expectJson(api.me.$get(), meSchema) }),
  list: () =>
    queryOptions({
      queryKey: accountKeys.all,
      queryFn: () => expectJson(api.admin.accounts.$get(), managedAccountSchema.array()),
    }),
  setRole: (id: string, role: AccountRole) =>
    expectOk(api.admin.accounts[":id"].role.$put({ param: { id }, json: { role } })),
  setLocked: (id: string, locked: boolean) =>
    expectOk(api.admin.accounts[":id"].lock.$put({ param: { id }, json: { locked } })),
  resetLink: (id: string) =>
    expectJson(api.admin.accounts[":id"]["reset-link"].$post({ param: { id } }), resetLinkSchema),
});

export type AccountsApi = ReturnType<typeof accountsApi>;
