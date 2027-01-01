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

it("shows a person's address behind the name, and only the name without one (#106)", () => {
  act(() =>
    root.render(
      <RequestList
        requests={[request]}
        cancelling={null}
        downloading={null}
        onCancel={() => {}}
        onDownload={() => {}}
      />,
    ),
  );
  const people = [...host.querySelectorAll("[data-testid=signature-request] li .truncate")];
  expect(people.map((shown) => shown.textContent)).toEqual(["Anna Berger anna@example.org", "Bernd Krause"]);
});
