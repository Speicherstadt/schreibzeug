import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  queryOptions,
} from "@tanstack/react-query";
import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AccountProvider } from "../account/context";
import type { Account } from "../api/account";
import { type Files, FilesProvider } from "../api/context";
import { SettingsPage } from "./settings-page";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const never = () => new Promise<never>(() => {});
const asked = (key: string) => queryOptions({ queryKey: [key], queryFn: never });

it("shows the password only once the storage above it has its height", async () => {
  const files = {
    queries: { storage: () => asked("storage") },
    tokens: { list: () => asked("tokens") },
    accounts: { me: () => asked("me") },
    info: { mode: "server" },
    mcpUrl: "https://example.org/mcp",
  } as unknown as Files;
  const queryClient = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  /** Was nach jedem Zeichnen zu sehen ist: das Passwort, und ob „Speicher“ schon seine Zeilen hat. */
  const drawn: { password: boolean; rows: boolean }[] = [];
  const look = () =>
    drawn.push({
      password: !host.querySelector('[aria-label="Passwort"]')?.closest(".invisible"),
      rows: host.querySelector("#speicher dl") !== null,
    });
  root.render(
    <QueryClientProvider client={queryClient}>
      <AccountProvider account={{ hasPassword: asked("password") } as unknown as Account}>
        <FilesProvider files={files}>
          <Profiler id="settings" onRender={look}>
            <SettingsPage />
          </Profiler>
        </FilesProvider>
      </AccountProvider>
    </QueryClientProvider>,
  );
  const watched = (key: string) =>
    queryClient
      .getQueryCache()
      .find({ queryKey: [key] })
      ?.getObserversCount() ?? 0;
  await vi.waitFor(() => expect([watched("password"), watched("storage")]).toEqual([2, 2]));
  // Der Speicher antwortet, während die Antwort zum Passwort schon gemeldet wird. TanStack Query meldet ihn erst danach
  // (query-core, notifyManager.ts); wer wegen des Passworts neu zeichnet, liest ihn aber schon.
  const storage = { usage: { files: 1, versions: 1, trash: 1 }, disk: null };
  new QueryObserver(queryClient, asked("password")).subscribe(
    notifyManager.batchCalls(({ isSuccess }) => {
      if (isSuccess) queryClient.setQueryData(["storage"], storage);
    }),
  );
  queryClient.setQueryData(["password"], true);
  await vi.waitFor(() => expect(drawn.at(-1)).toEqual({ password: true, rows: true }));
  root.unmount();
  host.remove();
  expect(drawn[0]).toEqual({ password: false, rows: false });
  expect(drawn).not.toContainEqual({ password: true, rows: false });
});
