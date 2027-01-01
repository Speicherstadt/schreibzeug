import type { PdfEditor } from "@schreibzeug/editor-core";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, type Files, FilesProvider } from "../api/context";
import { fileKeys } from "../api/files";
import { useSignatureRequests } from "./use-signature-requests";

vi.mock("../embed/bridge", () => ({ useEmbed: () => ({ post: () => {} }) }));
vi.mock("./signed-pages", () => ({ pagesOf: async () => [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORIGIN = "https://example.org";
const HTTP_500 = "Der Server antwortet nicht wie erwartet (HTTP 500).";
const host = document.createElement("div");
let root: Root;
let list: () => Promise<never[]>;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  onlineManager.setOnline(true);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  onlineManager.setOnline(true);
});
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 40))));
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((line) => line.textContent);

const refused = async (): Promise<never> => {
  throw Object.assign(new Error("x"), { status: 500, error: { kind: "internal", message: HTTP_500 } });
};
let handle: ReturnType<typeof useSignatureRequests>;
const Probe = () => {
  handle = useSignatureRequests({
    fileId: "f",
    name: "f.pdf",
    editor: {} as PdfEditor,
    unsaved: false,
    isReplaced: false,
    save: async () => true,
  });
  return handle.dialog;
};
const show = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 10_000 }, mutations: { networkMode: "always" } },
  });
  client.setQueryData(fileKeys.node("f"), { id: "f", role: "owner", version: 1 } as never);
  const files = {
    ...createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" }),
    signatureRequests: { list: () => list() },
  } as unknown as Files;
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <FilesProvider files={files}>
          <Probe />
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => handle.open?.());
  await settled();
  return client;
};

it("says once, where the list would be, that the server refused it", async () => {
  list = refused;
  await show();
  expect(alerts()).toEqual([`Vorgänge nicht geladen: ${HTTP_500}`]);
  expect(document.querySelector("dialog")?.textContent).not.toContain("Lädt …");
  expect(document.querySelector("dialog")?.textContent).not.toContain("noch keine Unterschriften");
});

it("keeps the list from before and says below it why it could not be loaded again", async () => {
  list = async () => [];
  const client = await show();
  expect(alerts()).toEqual([]);
  list = refused;
  await act(async () => void client.invalidateQueries({ queryKey: ["files", "signature-requests"] }));
  await settled();
  expect(alerts()).toEqual([HTTP_500]);
  expect(document.querySelector("dialog")?.textContent).toContain("noch keine Unterschriften");
});
