import { createHash } from "node:crypto";
import type { PdfEditor, SavedDocument } from "@schreibzeug/editor-core";
import { checkSignatures, readIdentity, signPdf } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { PDFDocument } from "pdf-lib";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MadeFrom } from "../api/files";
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

/** Der Dialog über dem geöffneten PDF; `copy` gibt der Editor beim Speichern zurück. */
const openSigning = (opened: Uint8Array, { copy = opened, modified = false } = {}) => {
  const state = {
    document: { modified, typing: false, pasting: false, held: false },
    session: { seen: 2, saved: 2, cuts: 0, lastAuthor: null },
  };
  const editor = {
    save: async () => ({ bytes: copy, session: SESSION }),
    store: { get: () => state },
  } as unknown as PdfEditor;
  const onReplace = vi.fn(async (_bytes: Uint8Array, _from: MadeFrom, _copy: SavedDocument) => {});
  const root = createRoot(document.createElement("div"));
  let signing: Signing | undefined;
  act(() =>
    root.render(
      <Probe
        editor={editor}
        bytes={opened}
        readOnly={false}
        onReplace={onReplace}
        onShow={(shown) => {
          signing = shown;
        }}
      />,
    ),
  );
  return { onReplace, sign: () => signing?.dialog.props.onSign(request) };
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

  it("signs what the editor shows, and says how much of the session it holds", async () => {
    const copy = await signedPdf();
    const { onReplace, sign } = openSigning(await signedPdf(), { copy });
    expect(await sign()).toBeNull();
    const [[bytes, from] = []] = onReplace.mock.calls;
    expect(from).toEqual({ session: SESSION, over: undefined });
    expect(Buffer.from(bytes as Uint8Array).subarray(0, copy.length)).toEqual(Buffer.from(copy));
    expect(await checkSignatures(bytes as Uint8Array)).toMatchObject([
      { intact: true, coversWholeFile: false },
      { intact: true, coversWholeFile: true },
    ]);
  });

  it("stores an unchanged PDF only over the opened bytes, also without HTTPS: another program may have written the file", async () => {
    const opened = await signedPdf();
    // Ohne HTTPS fehlt im Browser `crypto.subtle` (secure context).
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const { onReplace, sign } = openSigning(opened);
    expect(await sign()).toBeNull();
    const over = createHash("sha256").update(opened).digest("hex");
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(
      expect.any(Uint8Array),
      { session: SESSION, over },
      { bytes: opened, session: SESSION },
    );
  });

  it("does not ask for the opened bytes while the stored version still holds a change that was undone", async () => {
    const opened = await signedPdf();
    const { onReplace, sign } = openSigning(opened, { modified: true });
    expect(await sign()).toBeNull();
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(
      expect.any(Uint8Array),
      { session: SESSION },
      { bytes: opened, session: SESSION },
    );
  });

  it("stores nothing if the PDF changes only once the signature is being made", async () => {
    const { onReplace, sign } = openSigning(await signedPdf());
    const relay = { index: SESSION.index };
    // Wie der Server: Hält die Sitzung mehr als die signierte Kopie, lehnt er ab (collab/admission.ts).
    onReplace.mockImplementation(async (_bytes, { session }) => {
      if (session && session.index < relay.index) throw REFUSED;
    });
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    // Den ersten Hash rechnet signPdf, da hat der Editor seine Kopie schon gegeben.
    vi.spyOn(crypto.subtle, "digest").mockImplementationOnce((...args) => {
      relay.index += 1;
      return digest(...args);
    });
    expect(await sign()).toBe(m.use_digital_signing_changed());
    expect(relay.index).toBe(SESSION.index + 1);
  });

  it("says that someone else has changed the PDF when the server refuses it for that", async () => {
    const { onReplace, sign } = openSigning(await unsignedPdf());
    onReplace.mockRejectedValueOnce(REFUSED);
    expect(await sign()).toBe(m.use_digital_signing_changed());
  });
});
