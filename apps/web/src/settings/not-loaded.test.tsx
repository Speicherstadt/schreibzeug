import { apiError } from "@schreibzeug/files-api";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountProvider, UserProvider } from "../account/context";
import { createAccount } from "../api/account";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { AccessTokens } from "./access-tokens";
import { AccountsSection } from "./accounts-section";
import { PasswordSection } from "./password-section";
import { StorageSection } from "./storage-section";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@tanstack/react-router", () => ({ Link: () => null, useNavigate: () => async () => {} }));

/**
 * Was in jedem Abschnitt steht, wenn seine Daten fehlen, je Art des Fehlers: mit den echten API-Clients, nur `fetch`
 * ist ersetzt. Ohne Netz im Browser prüft es e2e/settings-offline.spec.ts.
 */

const ORIGIN = "https://example.org";
const NAMES = ["Speicher", "Passwort", "Zugangsschlüssel", "Konten"] as const;
type Name = (typeof NAMES)[number];
const UNREACHABLE = "Der Server ist nicht erreichbar.";
const PREFIX = "Deine Schlüssel sind nicht geladen: ";

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (status: number) => () =>
  new Response("<html><body>Proxy</body></html>", { status, headers: { "content-type": "text/html" } });
const refused = () => {
  throw new TypeError("Failed to fetch");
};
const good = (url: string) => {
  if (url.includes("/api/storage"))
    return json(200, {
      usage: { files: 1024, versions: 0, trash: 0 },
      disk: { total: 4096, free: 2048 },
      uploadLimit: 1024,
    })();
  if (url.includes("list-accounts"))
    return json(200, [
      {
        id: "1",
        providerId: "credential",
        accountId: "1",
        userId: "1",
        scopes: [],
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
    ])();
  return json(200, [])();
};

const host = document.createElement("div");
let root: Root;
let reply: (url: string) => Response | Promise<Response>;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  onlineManager.setOnline(true);
  vi.stubGlobal("fetch", async (input: unknown) =>
    reply(input instanceof Request ? input.url : String(input)),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});
const settled = (ms = 60) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const show = async (queries: { retry: boolean | number; retryDelay?: number } = { retry: false }) => {
  const client = new QueryClient({ defaultOptions: { queries } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AccountProvider account={createAccount(ORIGIN)}>
          <UserProvider user={{ id: "1", name: "Ada", email: "ada@example.org" }}>
            <FilesProvider files={createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" })}>
              <StorageSection />
              <PasswordSection />
              <AccessTokens />
              <AccountsSection />
            </FilesProvider>
          </UserProvider>
        </AccountProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
  return client;
};
const alerts = () =>
  Object.fromEntries(
    [...host.querySelectorAll("section")].map((section, at) => [
      NAMES[at],
      [...section.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent).join(" | "),
    ]),
  ) as Record<Name, string>;
const all = (reason: string, password = reason): Record<Name, string> => ({
  Speicher: reason,
  Passwort: password,
  Zugangsschlüssel: PREFIX + reason,
  Konten: reason,
});
const http = (status: number) => `Der Server antwortet nicht wie erwartet (HTTP ${status}).`;
const FAILED = "Das hat nicht geklappt. Bitte versuche es noch einmal.";
const NONE = { Speicher: "", Passwort: "", Zugangsschlüssel: "", Konten: "" };

describe("what a section says when it did not load", () => {
  for (const [how, answer, says] of [
    ["refused", refused, all(UNREACHABLE)],
    [
      "401 with a body",
      json(401, { error: apiError("unauthorized", "signed_out") }),
      all("Bitte melde dich an.", "Du bist nicht mehr angemeldet. Bitte melde dich neu an."),
    ],
    ["401 without", json(401, {}), all(http(401), "Du bist nicht mehr angemeldet. Bitte melde dich neu an.")],
    [
      "403 locked",
      json(403, { error: apiError("forbidden", "account_locked"), code: "ACCOUNT_LOCKED" }),
      all("Dieses Konto ist gesperrt. Wende dich an die Verwaltung des Servers."),
    ],
    ["403 message", json(403, { message: "Gesperrt vom Server." }), all(http(403), "Gesperrt vom Server.")],
    ["403 html", html(403), all(http(403), FAILED)],
    ["429 empty", json(429, {}), all(http(429), "Zu viele Versuche. Bitte warte einen Moment.")],
    ["500 json", json(500, {}), all(http(500), FAILED)],
    ["500 empty", () => new Response(null, { status: 500 }), all(http(500), FAILED)],
    ["502 html", html(502), all(http(502), FAILED)],
    ["200 html", html(200), all(UNREACHABLE)],
    [
      "200 broken json",
      () => new Response("{", { headers: { "content-type": "application/json" } }),
      all(UNREACHABLE),
    ],
  ] as const)
    it(how, async () => {
      reply = answer;
      await show();
      expect(alerts()).toEqual(says);
    });
});

describe("in between", () => {
  it("offline from the start, back while the server is off, then on", async () => {
    onlineManager.setOnline(false);
    reply = refused;
    await show();
    expect(alerts()).toEqual(all(UNREACHABLE));
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(alerts()).toEqual(all(UNREACHABLE));
    reply = good;
    await act(async () => onlineManager.setOnline(false));
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(alerts()).toEqual(NONE);
    expect(host.querySelectorAll('input[type="password"]')).toHaveLength(3);
  });

  it("the network goes between two tries", async () => {
    reply = json(500, {});
    await show({ retry: 3, retryDelay: 150 });
    expect(alerts()).toEqual(NONE);
    onlineManager.setOnline(false);
    await settled(300);
    expect(alerts()).toEqual(all(UNREACHABLE));
    expect(host.textContent).not.toContain("werden geladen");
    reply = good;
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(alerts()).toEqual(NONE);
  });

  it("while asked again, the reason stays the same line, so a screen reader reads it once", async () => {
    onlineManager.setOnline(false);
    reply = refused;
    await show({ retry: 3, retryDelay: 150 });
    const lines = () => [...host.querySelectorAll('[role="alert"]')];
    const before = lines();
    expect(before).toHaveLength(4);
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(lines()).toEqual(before);
    expect(lines().every((line, at) => line === before[at])).toBe(true);
    // Der Grund steht schon da: Daneben hieße „werden geladen“ das Gegenteil.
    expect(host.textContent).not.toContain("werden geladen");
    reply = good;
    await settled(300);
    expect(alerts()).toEqual(NONE);
  });

  it("while asked again, the latest reason stays, not the first one", async () => {
    onlineManager.setOnline(false);
    reply = json(500, {});
    const client = await show();
    expect(alerts()).toEqual(all(UNREACHABLE));
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(alerts()).toEqual(all(http(500), FAILED));
    reply = () => new Promise<Response>(() => {});
    await act(async () => void client.invalidateQueries());
    await settled();
    expect(client.isFetching()).toBe(4);
    expect(alerts()).toEqual(all(http(500), FAILED));
  });

  it("the reason comes as a line of its own, not as a new role on “loading”, which may stay silent", async () => {
    reply = json(500, {});
    await show({ retry: 1, retryDelay: 150 });
    const loading = [...host.querySelectorAll("p")].find((line) =>
      line.textContent?.includes("werden geladen"),
    );
    expect(loading).toBeDefined();
    await settled(300);
    expect(alerts().Konten).toBe(http(500));
    expect(loading?.isConnected).toBe(false);
  });

  it("an answer that is slow is no failure", async () => {
    reply = () => new Promise<Response>(() => {});
    await show();
    expect(alerts()).toEqual(NONE);
    expect(host.textContent).toContain("werden geladen");
  });

  it("what is loaded stays without a word of alarm when the network goes", async () => {
    reply = good;
    const client = await show();
    const field = host.querySelector<HTMLInputElement>('input[type="password"]');
    field?.focus();
    onlineManager.setOnline(false);
    await act(async () => void client.invalidateQueries());
    await settled();
    expect(alerts()).toEqual(NONE);
    expect(document.activeElement).toBe(field);
    expect(host.querySelector("dl")).not.toBeNull();
  });

  it("one section fails alone", async () => {
    reply = (url) => (url.includes("/api/tokens") ? json(503, {})() : good(url));
    await show();
    expect(alerts()).toEqual({ ...NONE, Zugangsschlüssel: PREFIX + http(503) });
  });
});
