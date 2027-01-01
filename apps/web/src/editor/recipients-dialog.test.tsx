import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { RecipientsDialog } from "./recipients-dialog";

vi.mock("./engine", () => ({ newConverter: () => ({}) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORIGIN = "https://example.org";
const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  onlineManager.setOnline(true);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));

it("does not take the reason of one folder along to the next, which is still loading", async () => {
  vi.stubGlobal("fetch", (input: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.includes("parent=gone")
      ? Promise.resolve(new Response("{}", { status: 404 }))
      : new Promise<Response>(() => {});
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FilesProvider files={createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" })}>
          <RecipientsDialog open folderId="gone" onClose={() => {}} onChoose={() => {}} />
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  await settled();
  const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((line) => line.textContent);
  expect(alerts()).toEqual(["Der Server antwortet nicht wie erwartet (HTTP 404)."]);
  await act(async () => document.querySelector<HTMLButtonElement>("dialog button[aria-label]")?.click());
  await settled();
  expect(alerts()).toEqual([]);
  expect(document.querySelector("dialog ul")?.textContent).toBe("Lädt …");
});
