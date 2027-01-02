import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureEvent, SignatureRequest } from "@schreibzeug/files-api";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSignatureRequests } from "./use-signature-requests";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ list: vi.fn(), events: vi.fn(), cancel: vi.fn() }));
vi.mock("../api/context", () => ({
  useFiles: () => ({
    info: { mode: "server" },
    queries: { node: () => ({ queryKey: ["files", "node", "f"], queryFn: async () => ({ role: "owner" }) }) },
    commands: {},
    signatureRequests: api,
  }),
}));
vi.mock("../embed/bridge", () => ({ useEmbed: () => ({ post: () => {} }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: string; params: { fileId: string } }) => (
    <a href={`/edit/${params.fileId}`}>{children}</a>
  ),
}));

const at = "2026-12-31T10:00:00.000Z";
const request = (status: SignatureRequest["status"]): SignatureRequest => ({
  id: "v",
  fileId: "f",
  version: 1,
  status,
  createdAt: at,
  expiresAt: "2027-12-31T10:00:00.000Z",
  resultFileId: null,
  reportFileId: null,
  ordered: false,
  signers: [
    {
      name: "Anna",
      email: "a@example.org",
      token: "t",
      mail: null,
      status: status === "completed" ? "signed" : "pending",
      signedAt: null,
      declineReason: null,
      fields: [],
    },
  ],
});
const event = (kind: SignatureEvent["kind"], signerName: string | null): SignatureEvent => ({
  kind,
  at,
  signerName,
  ip: null,
  sha256: null,
  byRequester: false,
});

const Host = () => {
  const { open, dialog } = useSignatureRequests({
    fileId: "f",
    name: "a.pdf",
    editor: {} as PdfEditor,
    unsaved: false,
    unseen: null,
    save: async () => true,
  });
  return (
    <>
      <button type="button" data-testid="open" disabled={!open} onClick={() => open?.()} />
      {dialog}
    </>
  );
};

const host = document.createElement("div");
let root: Root;
beforeEach(async () => {
  document.body.append(host);
  root = createRoot(host);
  api.list.mockResolvedValue([request("open")]);
  api.events.mockResolvedValue([event("created", null)]);
  // Wie main.tsx, nur ohne die Pausen zwischen den Versuchen.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Host />
      </QueryClientProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  onlineManager.setOnline(true);
  vi.resetAllMocks();
});

const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === name);
const settled = (check: () => void) => act(async () => vi.waitFor(check));
const log = () => document.querySelector('[data-testid="signature-request-log"]')?.textContent ?? "";
const openList = async () => {
  await settled(() => expect(document.querySelector("[data-testid=open]:not([disabled])")).not.toBeNull());
  await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=open]")?.click());
  await settled(() => expect(buttonNamed("Protokoll")).toBeDefined());
};
const openLog = async () => {
  await openList();
  await act(async () => buttonNamed("Protokoll")?.click());
  await settled(() => expect(log()).toContain("Vorgang angelegt"));
};

it("follows a cancellation", async () => {
  await openLog();
  api.cancel.mockResolvedValue(request("cancelled"));
  api.list.mockResolvedValue([request("cancelled")]);
  api.events.mockResolvedValue([event("created", null), event("cancelled", null)]);
  await act(async () => buttonNamed("Vorgang abbrechen …")?.click());
  await act(async () => buttonNamed("Ja, abbrechen")?.click());
  await settled(() => expect(log()).toContain("Vorgang abgebrochen"));
});

it("links the report when it is a file of its own", async () => {
  api.list.mockResolvedValue([{ ...request("completed"), resultFileId: "r", reportFileId: "p" }]);
  await openLog();
  const links = [...document.querySelectorAll('a[href^="/edit/"]')];
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Unterschriebenes PDF öffnen", "/edit/r"],
    ["Prüfbericht öffnen", "/edit/p"],
  ]);
});

it("says from where, in whose browser, and that the deadline ran out", async () => {
  api.events.mockResolvedValue([
    event("created", null),
    { ...event("signed", "Anna"), ip: "192.0.2.1", sha256: "ab12", byRequester: true },
    event("expired", null),
  ]);
  await openLog();
  const items = [...document.querySelectorAll('[data-testid="signature-request-log"] li')];
  expect(items.map((item) => item.querySelector("time + span")?.textContent)).toEqual([
    "Vorgang angelegt",
    "Unterschrieben: Anna (im Browser der damals anfordernden Person)IP-Adresse 192.0.2.1Prüfsumme (SHA-256) ab12",
    "Vorgang abgelaufen",
  ]);
});

it("says without a network why the log is missing, and shows it once the network is back (#597)", async () => {
  await openList();
  onlineManager.setOnline(false);
  await act(async () => buttonNamed("Protokoll")?.click());
  expect(log()).toBe("Der Server ist nicht erreichbar.");
  await act(async () => onlineManager.setOnline(true));
  await settled(() => expect(log()).toContain("Vorgang angelegt"));
});
