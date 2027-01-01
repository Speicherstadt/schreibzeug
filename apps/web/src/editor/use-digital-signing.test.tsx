import { createHash } from "node:crypto";
import type { PdfEditor } from "@schreibzeug/editor-core";
import { checkSignatures, readIdentity, signPdf } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { PDFDocument } from "pdf-lib";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { m } from "../paraglide/messages";
import { useDigitalSigning } from "./use-digital-signing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const certificate = makeP12("Anna Berger", "geheim");
const request = { certificate, password: "geheim", reason: "", location: "" };

const signedPdf = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const identity = await readIdentity(certificate, "geheim");
  if (!identity.ok) throw new Error("No identity.");
  const signed = await signPdf(await pdf.save(), identity.value, { date: new Date() });
  if (!signed.ok) throw new Error("Not signed.");
  return signed.value;
};

type SigningProps = Parameters<typeof useDigitalSigning>[0];
type Signing = ReturnType<typeof useDigitalSigning>;

const Probe = ({ onShow, ...props }: SigningProps & { onShow: (signing: Signing) => void }) => {
  onShow(useDigitalSigning(props));
  return null;
};

const SESSION = { baseVersion: 1, index: 2, key: "k", cuts: 0 };
const REFUSED = Object.assign(new Error("changed"), {
  status: 409,
  error: { kind: "conflict", code: "changed_since", message: "changed" },
});

/** Der Dialog über dem geöffneten PDF. `unsaved`: wie oft der Editor noch sagt, dass etwas ungespeichert ist. */
const openSigning = (opened: Uint8Array, { copy = opened, newest = opened, unsaved = 0 } = {}) => {
  const left = { unsaved };
  const state = () => ({
    document: { modified: left.unsaved-- > 0, typing: false, pasting: false, held: false },
    session: { seen: 2, saved: 2, cuts: 0, lastAuthor: null },
  });
  const editor = {
    save: async () => ({ bytes: copy, session: SESSION }),
    store: { get: state },
  } as unknown as PdfEditor;
  const onReplace = vi.fn(async (_bytes: Uint8Array, _from: object) => {});
  const save = vi.fn(async () => true);
  const root = createRoot(document.createElement("div"));
  let signing: Signing | undefined;
  act(() =>
    root.render(
      <Probe
        editor={editor}
        bytes={opened}
        readOnly={false}
        save={save}
        loadNewest={async () => newest}
        onReplace={onReplace}
        onShow={(shown) => {
          signing = shown;
        }}
      />,
    ),
  );
  return { onReplace, save, sign: () => signing?.dialog.props.onSign(request) };
};

const unsignedPdf = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  return pdf.save();
};
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("useDigitalSigning", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("signs a PDF without a signature as the engine saves it, and says how much of the session it holds", async () => {
    const { onReplace, save, sign } = openSigning(await unsignedPdf(), { unsaved: 1 });
    expect(await sign()).toBeNull();
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), { session: SESSION });
    expect(save).not.toHaveBeenCalled();
  });

  it("signs a signed PDF as it is stored, also without HTTPS: the engine would write it anew", async () => {
    const newest = await signedPdf();
    // Ohne HTTPS fehlt im Browser `crypto.subtle` (secure context).
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const { onReplace, save, sign } = openSigning(await signedPdf(), { copy: await unsignedPdf(), newest });
    expect(await sign()).toBeNull();
    const [[bytes, from] = []] = onReplace.mock.calls;
    expect(from).toEqual({ session: SESSION, over: sha256(newest) });
    expect(checkSignatures(bytes as Uint8Array)).toMatchObject([
      { intact: true, coversWholeFile: false },
      { intact: true, coversWholeFile: true },
    ]);
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a changed signed PDF first, and signs nothing if something is still not saved then", async () => {
    const saved = openSigning(await signedPdf(), { unsaved: 1 });
    expect(await saved.sign()).toBeNull();
    expect(saved.save).toHaveBeenCalledTimes(1);
    const unsaved = openSigning(await signedPdf(), { unsaved: 2 });
    expect(await unsaved.sign()).toBe(m.errors_not_all_saved());
    expect(unsaved.onReplace).not.toHaveBeenCalled();
  });

  it("says that someone else has changed the PDF when the server refuses it for that", async () => {
    const { onReplace, sign } = openSigning(await unsignedPdf());
    onReplace.mockRejectedValueOnce(REFUSED);
    expect(await sign()).toBe(m.use_digital_signing_changed());
  });
});
