import type { SignatureEvent, SignatureRequest } from "@schreibzeug/files-api";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ events: vi.fn() }));
vi.mock("../api/context", () => ({ useFiles: () => ({ signatureRequests: api }) }));

import { RequestLog } from "./signature-request-log";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const request = { id: "r1", fileId: "f1" } as SignatureRequest;
const created: SignatureEvent = {
  kind: "created",
  at: "2025-12-30T22:58:09.000Z",
  ip: "2001:db8::7",
  sha256: null,
  byRequester: true,
  signerName: null,
};
const signed: SignatureEvent = {
  ...created,
  kind: "signed",
  at: "2025-12-30T22:58:41.000Z",
  signerName: "Clara",
};

const host = document.createElement("div");
let root: Root;
let client: QueryClient;

const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const entries = () => [...host.querySelectorAll("li")].map((item) => item.textContent);
/** Zurück in diesen Tab, etwa nach „Hier unterschreiben lassen“. */
const returnToTab = async () => {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await settled();
};

beforeEach(async () => {
  api.events.mockReset();
  document.body.append(host);
  root = createRoot(host);
  // Wie main.tsx: Was jünger als zehn Sekunden ist, gilt als frisch.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RequestLog request={request} />
      </QueryClientProvider>,
    ),
  );
});
afterEach(async () => {
  focusManager.setFocused(undefined);
  await act(async () => root.unmount());
  host.remove();
});

const open = async () => {
  await act(async () => host.querySelector("button")?.click());
  await settled();
};

describe("the log of a signature request", () => {
  it("shows who signed meanwhile as soon as the tab is back, like the list above it", async () => {
    api.events.mockResolvedValueOnce([created]).mockResolvedValue([created, signed]);
    await open();
    expect(entries()).toHaveLength(1);
    await returnToTab();
    expect(entries()).toHaveLength(2);
  });

  it("keeps what it showed when loading it again fails, and says so", async () => {
    api.events.mockResolvedValueOnce([created, signed]).mockRejectedValue(new TypeError("offline"));
    await open();
    await act(async () => client.invalidateQueries());
    await settled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(entries()).toHaveLength(2);
  });

  it("loads again on “try again” after a failure", async () => {
    api.events.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue([created]);
    await open();
    expect(entries()).toHaveLength(0);
    await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] + button')?.click());
    await settled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(entries()).toHaveLength(1);
  });

  it("keeps the focus in the log when “try again” makes way for the loading", async () => {
    let answer = (_: SignatureEvent[]) => {};
    api.events.mockRejectedValueOnce(new TypeError("offline")).mockReturnValue(
      new Promise((done) => {
        answer = done;
      }),
    );
    await open();
    const retry = host.querySelector<HTMLButtonElement>('[role="alert"] + button');
    retry?.focus();
    await act(async () => retry?.click());
    await settled();
    expect(document.activeElement?.closest("[data-testid=signature-request-log]")).not.toBeNull();
    void answer;
  });

  it("says nothing about IP addresses where the server stores none", async () => {
    api.events.mockResolvedValue([created, signed].map((event) => ({ ...event, ip: null })));
    await open();
    expect(entries()).toHaveLength(2);
    expect(host.textContent).toContain("Wird diese Datei endgültig gelöscht");
    expect(host.textContent).not.toContain("IP");
  });

  it("says where the IP addresses are and are not, where there are some", async () => {
    api.events.mockResolvedValue([created]);
    await open();
    expect(host.textContent).toContain("IP-Adresse 2001:db8::7");
    expect(host.textContent).toContain("Die IP-Adressen stehen nur hier");
  });

  it("names seconds and the time zone, since the report in the PDF gives the same times in UTC", async () => {
    api.events.mockResolvedValue([created]);
    await open();
    expect(host.querySelector("time")?.textContent).toMatch(/:09 \S+$/);
  });
});
