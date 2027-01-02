import { createHash } from "node:crypto";
import type { PdfEditor } from "@schreibzeug/editor-core";
import { readIdentity, signPdf } from "@schreibzeug/pdf-sign";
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

/** Der Dialog über dem signierten PDF; `change` ist eine Änderung, von wem auch immer. */
const openSigning = (bytes: Uint8Array, editor = {} as PdfEditor) => {
  const onReplace = vi.fn(async (_bytes: Uint8Array, _over?: string) => {});
  const root = createRoot(document.createElement("div"));
  let signing: Signing | undefined;
  const show = (modified: boolean) =>
    act(() =>
      root.render(
        <Probe
          editor={editor}
          bytes={bytes}
          modified={modified}
          readOnly={false}
          onReplace={onReplace}
          onShow={(shown) => {
            signing = shown;
          }}
        />,
      ),
    );
  show(false);
  return { onReplace, sign: () => signing?.dialog.props.onSign(request), change: () => show(true) };
};

const unsignedPdf = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  return pdf.save();
};

describe("useDigitalSigning", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stores nothing if the signed PDF changes only once the signature is being made", async () => {
    const { onReplace, sign, change } = openSigning(await signedPdf());
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    // Den ersten Hash rechnet checkSignatures, den zweiten signPdf, nach der ersten Prüfung.
    vi.spyOn(crypto.subtle, "digest")
      .mockImplementationOnce(digest)
      .mockImplementationOnce((...args) => {
        change();
        return digest(...args);
      });
    expect(await sign()).toBe(m.use_digital_signing_signed_changed());
    expect(onReplace).not.toHaveBeenCalled();
  });

  it("signs a changed PDF without a signature as the engine saves it, whatever version is the newest", async () => {
    const saved = await unsignedPdf();
    const editor = { save: async () => ({ bytes: saved }) } as unknown as PdfEditor;
    const { onReplace, sign, change } = openSigning(await unsignedPdf(), editor);
    change();
    expect(await sign()).toBeNull();
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), undefined);
  });

  it("stores nothing if someone changes the signed PDF while it is being signed", async () => {
    const { onReplace, sign, change } = openSigning(await signedPdf());
    const answer = sign();
    change();
    expect(await answer).toBe(m.use_digital_signing_signed_changed());
    expect(onReplace).not.toHaveBeenCalled();
  });

  it("stores a signed PDF only over the opened bytes, also without HTTPS", async () => {
    const bytes = await signedPdf();
    // Ohne HTTPS fehlt im Browser `crypto.subtle` (secure context).
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const { onReplace, sign } = openSigning(bytes);
    expect(await sign()).toBeNull();
    const opened = createHash("sha256").update(bytes).digest("hex");
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), opened);
  });
});
