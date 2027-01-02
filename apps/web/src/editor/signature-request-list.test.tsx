import type { SignatureRequest } from "@schreibzeug/files-api";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RequestList } from "./signature-request-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const person = (name: string, email: string): SignatureRequest["signers"][number] => ({
  name,
  email,
  token: `token-${name}`,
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
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = (shown: SignatureRequest) =>
  act(() =>
    root.render(
      <RequestList
        requests={[shown]}
        cancelling={null}
        downloading={null}
        onCancel={() => {}}
        onDownload={() => {}}
      />,
    ),
  );

it("shows a person's address behind the name, and only the name without one (#106)", () => {
  show(request);
  const people = [...host.querySelectorAll("[data-testid=signature-request] li .truncate")];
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
