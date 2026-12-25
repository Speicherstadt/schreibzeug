import {
  type AccountContents,
  type ApiErrorCode,
  apiError,
  type ManagedAccount,
} from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider, queryOptions } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountProvider, UserProvider } from "../account/context";
import type { Account } from "../api/account";
import { accountKeys } from "../api/accounts";
import { expectOk } from "../api/client";
import { type Files, FilesProvider } from "../api/context";
import { AccountsSection } from "./accounts-section";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => async () => {} }));

const entry = (id: string, more: Partial<ManagedAccount> = {}): ManagedAccount => ({
  id,
  name: id,
  email: `${id.toLowerCase()}@example.org`,
  role: "user",
  locked: false,
  lastSignInAt: null,
  usedBytes: 0,
  canReset: true,
  ...more,
});
const ADA = entry("Ada", { role: "admin" });
const contents: AccountContents = { files: 2, withOthers: 0, signatureRequests: 0, openSignatureRequests: 0 };

/** Der Server, wie die Seite ihn sieht: seine Konten jetzt, und woran das Löschen scheitert. */
const serverWith = (state: { accounts: ManagedAccount[]; refusal: ApiErrorCode }) => {
  const remove = vi.fn(async () => {
    throw Object.assign(new Error(), { status: 409, error: apiError("conflict", state.refusal) });
  });
  const accounts = {
    list: () => queryOptions({ queryKey: accountKeys.all, queryFn: async () => state.accounts }),
    contents: (id: string) =>
      queryOptions({ queryKey: accountKeys.contents(id), queryFn: async () => contents, gcTime: 0 }),
    remove,
  };
  return { files: { accounts, info: { mode: "server" } } as unknown as Files, remove };
};

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const show = async (files: Files) => {
  // Wie in main.tsx: Was geladen ist, gilt zehn Sekunden als frisch.
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <AccountProvider account={{} as Account}>
          <UserProvider user={{ id: ADA.id, name: ADA.name, email: ADA.email }}>
            <FilesProvider files={files}>
              <AccountsSection />
            </FilesProvider>
          </UserProvider>
        </AccountProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
};
const click = async (element: Element | null | undefined) => {
  if (!element) throw new Error("Nothing to click");
  await act(async () => (element as HTMLElement).click());
  await settled();
};
const byText = (selector: string, text: string) =>
  [...document.querySelectorAll(selector)].find((element) => element.textContent?.trim() === text);
const rows = () =>
  [...host.querySelectorAll("li[data-account]")].map((row) => row.getAttribute("data-account"));
const askToDelete = async (email: string) => {
  await click(host.querySelector(`li[data-account="${email}"] [aria-haspopup="menu"]`));
  await click(byText('[role="menuitem"]', "Konto löschen …"));
};
const recipients = () => [...document.querySelectorAll("select option")].map((option) => option.textContent);
const choose = async (id: string) => {
  const select = document.querySelector("select") as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, id);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

describe("deleting an account that the server refuses", () => {
  it("offers only accounts that still take the files, and asks to choose again", async () => {
    const state = {
      accounts: [ADA, entry("Ben"), entry("Clara"), entry("Dora")],
      refusal: "transfer_target" as const,
    };
    const { files, remove } = serverWith(state);
    await show(files);
    await askToDelete("ben@example.org");
    await choose("Clara");
    // Inzwischen hat ein anderer Admin Clara gesperrt.
    state.accounts = [ADA, entry("Ben"), entry("Clara", { locked: true }), entry("Dora")];
    await click(byText("button", "Übertragen und löschen"));

    expect(document.querySelector('dialog [role="alert"]')?.textContent).toContain("Wähle ein anderes");
    expect(recipients()).toEqual(["Konto wählen", "Ada (ada@example.org)", "Dora (dora@example.org)"]);
    await click(byText("button", "Übertragen und löschen"));
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("drops the row of an account another admin has deleted meanwhile", async () => {
    const state = { accounts: [ADA, entry("Ben")], refusal: "account_not_found" as const };
    const { files } = serverWith(state);
    await show(files);
    await askToDelete("ben@example.org");
    await choose("Ada");
    state.accounts = [ADA];
    await click(byText("button", "Übertragen und löschen"));

    expect(document.querySelector('dialog [role="alert"]')?.textContent).toBe("Dieses Konto gibt es nicht.");
    expect(rows()).toEqual(["ada@example.org"]);
  });
});

/** docs/accounts.md: Ohne Antwort des Servers kann das Konto gelöscht sein, und die Meldung sagt das. */
describe("deleting an account when something other than the server answers", () => {
  const failWith = async (reply: () => Response) => {
    const { files, remove } = serverWith({ accounts: [ADA, entry("Ben")], refusal: "account_not_found" });
    remove.mockImplementation(() => expectOk(Promise.resolve(reply())) as Promise<never>);
    await show(files);
    await askToDelete("ben@example.org");
    await choose("Ada");
    await click(byText("button", "Übertragen und löschen"));
    return document.querySelector('dialog [role="alert"]')?.textContent;
  };

  for (const status of [502, 503, 504])
    it(`leaves open whether the account is deleted after a proxy's ${status}`, async () => {
      expect(await failWith(() => new Response("<h1>Proxy</h1>", { status }))).toBe(
        "Keine Antwort vom Server. Ob das Konto von Ben (ben@example.org) gelöscht ist, zeigt sich nach dem Neuladen der Seite.",
      );
    });

  it("keeps the server's own words for its own error", async () => {
    const reply = () => Response.json({ error: { kind: "internal", message: "kaputt" } }, { status: 500 });
    expect(await failWith(reply)).toBe("kaputt");
  });
});
