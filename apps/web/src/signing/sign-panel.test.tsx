import type { PdfEditor } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SignPanel } from "./sign-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ sign: vi.fn() }));
vi.mock("../api/context", () => ({ useFiles: () => ({ signing: api }) }));
// Ohne Zeichenfläche: Hier zählt nur, was die Seite nach dem Senden und dem Schließen sagt.
vi.mock("../editor/signature-dialog", () => ({
  SignatureDialog: ({ open, onClose, onInsert }: Record<string, unknown>) =>
    open ? (
      <div>
        <button type="button" data-testid="send" onClick={() => (onInsert as (s: unknown[]) => void)([])} />
        <button type="button" data-testid="cancel" onClick={onClose as () => void} />
      </div>
    ) : null,
}));

const signing: Signing = {
  fileName: "Vertrag.pdf",
  requesterName: "Clara",
  signerName: "Anna Berger",
  fields: [],
  waitingFor: 0,
  expiresAt: "2027-01-24T10:00:00Z",
};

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

const click = (selector: string) =>
  act(async () => {
    host.querySelector<HTMLButtonElement>(selector)?.click();
  });

const settled = (check: () => void) => act(async () => vi.waitFor(check));

it("speaks to the signer on the page too, when the dialog was closed while sending", async () => {
  const sending = Promise.withResolvers<never>();
  api.sign.mockReturnValue(sending.promise);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <SignPanel
          token="t"
          signing={signing}
          editor={{} as PdfEditor}
          onSigned={() => {}}
          onDeclined={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    [...host.querySelectorAll("button")].find((button) => button.textContent === "Unterschreiben …")?.click();
  });
  await click("[data-testid=send]");
  await settled(() => expect(host.querySelector('[role="status"]')?.textContent).toBe("Wird gesendet …"));
  await click("[data-testid=cancel]");
  await act(async () => {
    sending.reject(
      Object.assign(new Error(), {
        status: 500,
        error: { kind: "internal", code: "signing_certificate_expired", message: "" },
      }),
    );
  });
  await settled(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  // Ohne den Satz zur Zeichnung: Mit dem Fenster ist sie weg.
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "Unterschreiben geht gerade nicht. Das liegt nicht an dir. Bitte sag der Person Bescheid, die dich darum gebeten hat.",
  );
});
