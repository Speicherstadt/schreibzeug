import type { SignatureRequest, SignerMail } from "@schreibzeug/files-api";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestList, type RequestListProps } from "./signature-request-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const person = (name: string, email: string): SignatureRequest["signers"][number] => ({
  name,
  email,
  token: `token-${name}`,
  mail: null,
  status: "pending",
  signedAt: null,
  declineReason: null,
  fields: [],
});

const request: SignatureRequest = {
  id: "vorgang",
  fileId: "datei",
  version: 1,
  status: "open",
  createdAt: "2026-12-30T10:00:00Z",
  expiresAt: "2027-01-06T10:00:00Z",
  resultFileId: null,
  reportFileId: null,
  ordered: false,
  signers: [person("Anna Berger", "anna@example.org"), person("Bernd Krause", "")],
};

const host = document.createElement("div");
let root: Root;
const onMailAgain = vi.fn();
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  onMailAgain.mockReset();
  act(() => root.unmount());
  host.remove();
});

const show = (shown: SignatureRequest, mailing: Partial<RequestListProps> = {}) =>
  act(() =>
    root.render(
      <RequestList
        requests={[shown]}
        cancelling={null}
        downloading={null}
        onCancel={() => {}}
        onDownload={() => {}}
        canMail
        mailingAgain={null}
        onMailAgain={onMailAgain}
        {...mailing}
      />,
    ),
  );

it("shows a person's address behind the name, and only the name without one (#106)", () => {
  show(request);
  const people = [...host.querySelectorAll("[data-testid=signature-request] li [data-testid=signer]")];
  expect(people.map((shown) => shown.textContent)).toEqual(["Anna Berger anna@example.org", "Bernd Krause"]);
});

it("shows why a person declined, as text, and nothing where no reason was given (#730)", () => {
  const reason = "Der Preis stimmt nicht.\n<img src=x onerror=alert(1)> & „王“";
  const [anna, bernd] = request.signers as [
    SignatureRequest["signers"][number],
    SignatureRequest["signers"][number],
  ];
  const declined = { ...request, status: "declined" as const };
  show({ ...declined, signers: [anna, { ...bernd, status: "declined", declineReason: reason }] });
  const people = [...host.querySelectorAll("[data-testid=signature-request] li")];
  expect(people.map((person) => person.querySelector("[data-testid=decline-reason]")?.textContent)).toEqual([
    undefined,
    reason,
  ]);
  expect(host.querySelector("img")).toBeNull();

  show({ ...declined, signers: [anna, { ...bernd, status: "declined" }] });
  expect(host.querySelector("[data-testid=decline-reason]")).toBeNull();
  expect(host.textContent).not.toContain("Grund");
});

it.each([
  [10, null],
  [11, "0"],
])("a reason of %i lines has tabindex %s (#730)", (count, tabindex) => {
  const [anna] = request.signers as [SignatureRequest["signers"][number]];
  const reason = Array.from({ length: count }, (_, index) => `Zeile ${index + 1}`).join("\n");
  show({ ...request, status: "declined", signers: [{ ...anna, status: "declined", declineReason: reason }] });
  expect(host.querySelector("[data-testid=decline-reason]")?.getAttribute("tabindex")).toBe(tabindex);
});

const [anna, bernd] = request.signers as [
  SignatureRequest["signers"][number],
  SignatureRequest["signers"][number],
];
const mailed = (mail: SignerMail): SignatureRequest => ({
  ...request,
  signers: [{ ...anna, token: null, mail }, bernd],
});
const mailStatus = () => host.querySelector("[data-testid=signer-mail]")?.textContent;
const againButton = () =>
  [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Erneut senden"));

it.each([
  ["sending", "E-Mail wird verschickt …"],
  ["sent", "E-Mail verschickt"],
  ["failed", "E-Mail nicht verschickt"],
] as const)("says how the email to a person stands instead of showing a link: %s (#751)", (mail, text) => {
  show(mailed(mail));
  expect(mailStatus()).toBe(text);
  // Nur Bernd, ohne Adresse, hat noch einen Link zum Weitergeben und kann hier unterschreiben.
  expect([...host.querySelectorAll("input")].map(({ value }) => value)).toEqual([
    `${window.location.origin}/sign/token-Bernd Krause`,
  ]);
  expect(host.querySelectorAll('a[target="_blank"]')).toHaveLength(1);
  expect(host.querySelector("[data-testid=mail-hint]")?.textContent).toContain("Der Mailserver hat");
});

it("offers no sending before it is the person's turn (#751)", () => {
  show(mailed("planned"));
  expect(mailStatus()).toBe("bekommt die E-Mail später");
  expect(againButton()).toBeUndefined();
});

it("sends the email to a person again, but not while one is on its way (#751)", () => {
  show(mailed("failed"));
  act(() => againButton()?.click());
  expect(onMailAgain.mock.calls).toEqual([[mailed("failed"), 0]]);
  for (const [shown, more] of [
    [mailed("sending"), {}],
    [mailed("sent"), { mailingAgain: { id: "vorgang", at: 0 } }],
  ] as const) {
    show(shown, more);
    expect(againButton()?.getAttribute("aria-disabled")).toBe("true");
    expect(mailStatus()).toBe("E-Mail wird verschickt …");
    act(() => againButton()?.click());
  }
  expect(onMailAgain).toHaveBeenCalledTimes(1);
});

it("offers no sending where there is none, and says nothing of emails once it no longer matters (#751)", () => {
  show(mailed("sent"), { canMail: false });
  expect(mailStatus()).toBe("E-Mail verschickt");
  expect(againButton()).toBeUndefined();
  show({ ...mailed("sent"), status: "cancelled" });
  expect(mailStatus()).toBeUndefined();
  expect(host.querySelector("[data-testid=mail-hint]")).toBeNull();
});
