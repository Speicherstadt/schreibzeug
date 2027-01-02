import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureRequest, SignerMail } from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSignatureRequests } from "./use-signature-requests";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), mailAgain: vi.fn() }));
const place = vi.hoisted(() => ({ signatureMail: true, embedded: false }));
vi.mock("../api/context", () => ({
  useFiles: () => ({
    info: { mode: "server", ...(place.signatureMail && { signatureMail: true }) },
    queries: {
      node: () => ({
        queryKey: ["files", "node", "f"],
        queryFn: async () => ({ role: "owner", version: 3 }),
      }),
    },
    commands: { content: async () => new Uint8Array() },
    signatureRequests: api,
  }),
}));
vi.mock("../embed/bridge", () => ({ useEmbed: () => ({ embedded: place.embedded, post: () => {} }) }));
vi.mock("./signed-pages", () => ({ pagesOf: async () => [{ width: 600, height: 800 }] }));
vi.mock("./signature-page-image", () => ({ shownPageImage: () => null }));

const person = (name: string, mail: SignerMail | null): SignatureRequest["signers"][number] => ({
  name,
  email: mail ? `${name}@example.org` : "",
  token: mail ? null : `token-${name}`,
  mail,
  status: "pending",
  signedAt: null,
  declineReason: null,
  fields: [],
});
const request = (...signers: SignatureRequest["signers"]): SignatureRequest => ({
  id: "v",
  fileId: "f",
  version: 3,
  status: "open",
  createdAt: "2026-12-31T10:00:00.000Z",
  expiresAt: "2027-12-31T10:00:00.000Z",
  resultFileId: null,
  reportFileId: null,
  ordered: false,
  signers,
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
beforeEach(() => {
  Object.assign(place, { signatureMail: true, embedded: false });
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.resetAllMocks();
});

const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim().startsWith(name));
const click = (name: string) => act(async () => buttonNamed(name)?.click());
const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** Mit einem `act` je Versuch: Was dazwischen ankommt, zeichnet React erst an dessen Ende. */
const settled = (check: () => void) =>
  vi.waitFor(
    async () => {
      await wait(10);
      check();
    },
    { timeout: 4_000 },
  );
const notice = () => document.querySelector("[data-testid=signature-request-notice]")?.textContent;
const mailBox = () =>
  [...document.querySelectorAll("label")]
    .find(({ textContent }) => textContent === "Links per E-Mail verschicken")
    ?.querySelector("input");
const openList = async (listed: SignatureRequest[]) => {
  api.list.mockResolvedValue(listed);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Host />
      </QueryClientProvider>,
    ),
  );
  await settled(() => expect(document.querySelector("[data-testid=open]:not([disabled])")).not.toBeNull());
  await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=open]")?.click());
  await settled(() => expect(document.querySelector("dialog")?.textContent).not.toContain("Lädt …"));
};
const type = (id: string, value: string) =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>(`input[id$="${id}"]`);
    if (!input) throw new Error(`Kein Feld ${id}`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const openForm = async () => {
  await openList([]);
  await click("Neuer Vorgang …");
  await settled(() => expect(buttonNamed("Feld hinzufügen")).toBeDefined());
};
const submit = async (created: SignatureRequest) => {
  api.create.mockResolvedValue(created);
  await type("-name-0", "Anna");
  await click("Feld hinzufügen");
  await click("Unterschriften anfordern");
  await settled(() => expect(api.create).toHaveBeenCalledTimes(1));
  return api.create.mock.calls[0]?.[1];
};

describe("the choice in the form", () => {
  it("sends the links by email unless switched off", async () => {
    await openForm();
    expect(mailBox()?.checked).toBe(true);
    expect(await submit(request(person("Anna", "sending"), person("Bernd", null)))).toMatchObject({
      mail: true,
      version: 3,
    });
    await settled(() =>
      expect(notice()).toBe(
        "Vorgang angelegt. Die Links werden per E-Mail verschickt; die übrigen gibst du unten weiter.",
      ),
    );
  });

  it("switched off, leaves the links to the requester", async () => {
    await openForm();
    await act(async () => mailBox()?.click());
    expect(await submit(request(person("Anna", null)))).toMatchObject({ mail: false });
    await settled(() => expect(notice()).toBe("Vorgang angelegt. Gib die Links unten weiter."));
  });

  it.each([
    ["on a server without a mail server", { signatureMail: false }],
    ["inside Kontext, which sends them itself", { embedded: true }],
  ])("is not there %s", async (_, where) => {
    Object.assign(place, where);
    await openForm();
    expect(mailBox()).toBeUndefined();
    expect(await submit(request(person("Anna", null)))).toMatchObject({ mail: false });
  });
});

describe("the list", () => {
  it("does not say inside Kontext that Schreibzeug sends no email, above one it sent outside", async () => {
    Object.assign(place, { embedded: true });
    await openList([request(person("Anna", "sent"))]);
    const text = document.querySelector("dialog")?.textContent;
    expect(text).toContain("E-Mail verschickt");
    expect(text).not.toContain("verschickt keine Mails");
    expect(buttonNamed("Erneut senden")).toBeUndefined();
  });

  it("asks again until the mail server has answered, and says how it ended", async () => {
    await openList([request(person("Anna", "sending"), person("Bernd", "sending"))]);
    expect(document.querySelector("dialog")?.textContent).toContain("E-Mail wird verschickt …");
    api.list.mockResolvedValue([request(person("Anna", "sent"), person("Bernd", "failed"))]);
    await settled(() =>
      expect(notice()).toBe("E-Mail an Anna verschickt. E-Mail an Bernd nicht verschickt."),
    );
    const asked = api.list.mock.calls.length;
    await wait(2_300);
    expect(api.list).toHaveBeenCalledTimes(asked);
  });

  it("counts the emails that went out, and names only those that did not", async () => {
    const people = ["Anna", "Bernd", "Clara", "Dora"];
    await openList([request(...people.map((name) => person(name, "sending")))]);
    api.list.mockResolvedValue([
      request(...people.map((name) => person(name, name < "C" ? "sent" : "failed"))),
    ]);
    await settled(() =>
      expect(notice()).toBe("2 E-Mails verschickt. E-Mail an Clara, Dora nicht verschickt."),
    );
  });

  it("sends an email again and says so, or why not", async () => {
    await openList([request(person("Bernd", null), person("Anna", "failed"))]);
    api.mailAgain.mockResolvedValueOnce(request());
    await click("Erneut senden");
    expect(api.mailAgain).toHaveBeenCalledWith("v", 1);
    await settled(() => expect(notice()).toBe("Die E-Mail an Anna wird noch einmal verschickt."));
    api.mailAgain.mockRejectedValueOnce(
      Object.assign(new Error("x"), {
        status: 429,
        error: { kind: "too_many_requests", message: "Zu viel." },
      }),
    );
    await click("Erneut senden");
    await settled(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toBe("E-Mail erneut senden: Zu viel."),
    );
    expect(notice()).toBe("");
  });
});
