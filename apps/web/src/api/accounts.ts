import {
  type AccountRole,
  accountContentsSchema,
  type DeleteAccount,
  managedAccountSchema,
  meSchema,
  resetLinkSchema,
} from "@schreibzeug/files-api";
import { queryOptions } from "@tanstack/react-query";
import { type ApiClient, expectJson, expectOk } from "./client";

export const accountKeys = {
  me: ["me"] as const,
  all: ["admin", "accounts"] as const,
  contents: (id: string) => ["admin", "account-contents", id] as const,
};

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
  /** Was zum Konto gehört, immer frisch gezählt: Danach entscheidet jemand über etwas Endgültiges. */
  contents: (id: string) =>
    queryOptions({
      queryKey: accountKeys.contents(id),
      queryFn: () =>
        expectJson(api.admin.accounts[":id"].contents.$get({ param: { id } }), accountContentsSchema),
      gcTime: 0,
    }),
  /** Löscht das Konto; seine Dateien gehen an ein anderes oder mit. */
  remove: (id: string, files: DeleteAccount["files"]) =>
    expectOk(api.admin.accounts[":id"].delete.$post({ param: { id }, json: { files } })),
  resetLink: (id: string) =>
    expectJson(api.admin.accounts[":id"]["reset-link"].$post({ param: { id } }), resetLinkSchema),
});

export type AccountsApi = ReturnType<typeof accountsApi>;
