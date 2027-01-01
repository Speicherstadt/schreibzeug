import { apiError } from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApiClient } from "../api/client";
import { createFiles, FilesProvider } from "../api/context";
import { ConvertPage } from "./convert-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => async () => {} }));
const converter = vi.hoisted(() => ({ convert: vi.fn(), terminate: () => {} }));
vi.mock("./engine", () => ({ newConverter: () => converter }));

/** Was dasteht, wenn die Kopie einer alten Datei nicht entsteht: der Grund, aber nichts Technisches. */

const ORIGIN = "https://example.org";
const file = { name: "Brief.doc", bytes: new Uint8Array(), parentId: null, owned: true };

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const failureAfterConverting = async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <FilesProvider files={createFiles(createApiClient(ORIGIN), ORIGIN, { mode: "server" })}>
          <ConvertPage file={file as never} name={file.name} onClose={() => {}} />
        </FilesProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    host.querySelector("button")?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return host.querySelector("[role=alert]")?.textContent;
};

it("does not blame the server, or show technical text, for a file the converter cannot read", async () => {
  converter.convert.mockRejectedValue(new Error("x2t: error 88"));
  expect(await failureAfterConverting()).toBe(
    "Die Datei ließ sich nicht umwandeln: Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.",
  );
});

it("says what the server refused, or that it did not answer", async () => {
  converter.convert.mockResolvedValue({ bytes: new Uint8Array(), media: {} });
  vi.stubGlobal(
    "fetch",
    async () => new Response(JSON.stringify({ error: apiError("forbidden", "view_only") }), { status: 403 }),
  );
  const refused = await failureAfterConverting();
  expect(refused).toMatch(/^Die Datei ließ sich nicht umwandeln: ./);
  expect(refused).not.toContain("nicht erreichbar");
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  expect(await failureAfterConverting()).toBe(
    "Die Datei ließ sich nicht umwandeln: Der Server ist nicht erreichbar.",
  );
});
