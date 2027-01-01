import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { PageStatus } from "./page-status";
import { RecentPage } from "./recent-page";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const settled = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));

/** Wer den Tab wechselt, während die Liste es nach einem Fehler noch einmal versucht, hat trotzdem Netz. */
it("does not call the server unreachable because the tab was in the background between two tries", async () => {
  const fetched = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetched);
  const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 50 } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <FilesProvider files={createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" })}>
          <PageStatus>
            <RecentPage />
          </PageStatus>
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await settled(150);
  expect(onlineManager.isOnline()).toBe(true);
  expect(fetched).toHaveBeenCalled();
  // Zurück im Tab; die Antwort auf den nächsten Versuch steht noch aus.
  fetched.mockImplementation(() => new Promise<Response>(() => {}));
  visibility.mockReturnValue("visible");
  act(() => void window.dispatchEvent(new Event("visibilitychange")));
  await settled(20);
  expect(host.textContent).not.toContain("Der Server ist nicht erreichbar.");
  expect(host.textContent).toContain("Lädt …");
});
