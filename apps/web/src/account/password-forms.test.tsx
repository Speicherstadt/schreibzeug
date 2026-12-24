import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Account, passwordFailure } from "../api/account";
import { type Files, FilesProvider } from "../api/context";
import { PasswordSection } from "../settings/password-section";
import { AccountProvider } from "./context";
import { ResetPage } from "./reset-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const OLD = "das-alte-passwort";
const NEXT = "das-neue-passwort";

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

/** Zeigt ein Formular; `send` ist die Anfrage, die das neue Passwort setzt. */
const show = async (form: ReactNode, send: () => Promise<void>) => {
  const mutationCache = new MutationCache();
  const queryClient = new QueryClient({ mutationCache });
  const account = {
    hasPassword: { queryKey: ["has-password"], queryFn: async () => true },
    changePassword: send,
    resetPassword: send,
  } as unknown as Account;
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <AccountProvider account={account}>
          <FilesProvider files={{ info: { mode: "server" } } as unknown as Files}>{form}</FilesProvider>
        </AccountProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
  return mutationCache;
};

/** Tippt wie eine Person: React bemerkt nur einen Wert, den der Setter des Browsers setzt. */
const type = (label: string, value: string) =>
  act(async () => {
    const id = [...host.querySelectorAll("label")].find(({ textContent }) => textContent === label)?.htmlFor;
    const input = document.getElementById(id ?? "") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = async () => {
  await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
  await settled();
};
const fillNew = async (repeat = NEXT) => {
  await type("Neues Passwort", NEXT);
  await type("Neues Passwort wiederholen", repeat);
};
const alertText = () => host.querySelector('[role="alert"]')?.textContent;
const leave = async () => {
  await act(async () => root.render(null));
  await settled();
};
const kept = (cache: MutationCache) => JSON.stringify(cache.getAll().map(({ state }) => state.variables));

const lost = async () => {
  throw passwordFailure(null, true, () => "Vielleicht gilt es schon.");
};

describe("the forms that set a password", () => {
  for (const [outcome, send] of [
    ["success", async () => {}],
    ["a lost answer", lost],
  ] as const) {
    it(`forget the passwords once the settings are left, after ${outcome}`, async () => {
      const cache = await show(<PasswordSection />, send);
      await type("Aktuelles Passwort", OLD);
      await fillNew();
      await submit();
      expect(cache.getAll()).toHaveLength(1);
      await leave();
      expect(kept(cache)).not.toContain(OLD);
      expect(kept(cache)).not.toContain(NEXT);
    });

    it(`forget the password once the reset page is left, after ${outcome}`, async () => {
      const cache = await show(<ResetPage token="t" />, send);
      await fillNew();
      await submit();
      expect(cache.getAll()).toHaveLength(1);
      await leave();
      expect(kept(cache)).not.toContain(NEXT);
    });
  }

  it("show only the mistake in the form, not the answer to the reset before it", async () => {
    await show(<ResetPage token="t" />, lost);
    await fillNew();
    await submit();
    expect(alertText()).toBe("Vielleicht gilt es schon.");
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
    await type("Neues Passwort wiederholen", "vertippt-vertippt");
    await submit();
    expect(alertText()).toBe("Die beiden neuen Passwörter sind verschieden.");
    expect(host.querySelector('a[href="/login"]')).toBeNull();
    await type("Neues Passwort wiederholen", NEXT);
    expect(alertText()).toBeUndefined();
  });
});
