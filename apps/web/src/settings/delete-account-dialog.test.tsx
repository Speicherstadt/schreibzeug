import type { ManagedAccount } from "@schreibzeug/files-api";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { DeleteAccountDialog, type DeletePlan } from "./delete-account-dialog";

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
const planFor = (id: string): DeletePlan => ({
  entry: { id, name: id, email: `${id}@example.org` } as ManagedAccount,
  files: "transfer",
  to: "",
});

it("does not take the reason for one account along to the next, whose files are still being counted", async () => {
  vi.stubGlobal("fetch", (input: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.includes("/ben/")
      ? Promise.resolve(new Response("{}", { status: 404 }))
      : new Promise<Response>(() => {});
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const files = createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" });
  const show = async (plan: DeletePlan | null) => {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <FilesProvider files={files}>
            <DeleteAccountDialog
              plan={plan}
              recipients={[]}
              self={false}
              remove={{ start: () => {}, forget: () => {}, failure: undefined, isPending: false }}
              onChange={() => {}}
            />
          </FilesProvider>
        </QueryClientProvider>,
      ),
    );
    await act(async () => void (await new Promise((done) => setTimeout(done, 30))));
    return [...document.querySelectorAll('[role="alert"]')].map((line) => line.textContent);
  };
  expect(await show(planFor("ben"))).toEqual(["Der Server antwortet nicht wie erwartet (HTTP 404)."]);
  expect(await show(null)).toEqual([]);
  expect(await show(planFor("cem"))).toEqual([]);
  expect(document.querySelector("dialog")?.textContent).toContain("Dateien werden gezählt …");
});
