import type { SignatureCheck } from "@schreibzeug/pdf-sign";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useSignatureChecks } from "./pdf-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const checking = vi.hoisted(() => new Map<Uint8Array, (checks: unknown[]) => void>());
vi.mock("./digital-signature", async (original) => ({
  ...(await original<typeof import("./digital-signature")>()),
  loadPdfSign: async () => ({
    checkSignatures: (bytes: Uint8Array) => new Promise((resolve) => checking.set(bytes, resolve)),
  }),
}));

type ProbeProps = { bytes: Uint8Array; onShow: (checks: SignatureCheck[]) => void };

const Probe = ({ bytes, onShow }: ProbeProps) => {
  onShow(useSignatureChecks(bytes));
  return null;
};

it("shows no result of the PDF before, whose check ends only after the next one is open", async () => {
  const onShow = vi.fn<ProbeProps["onShow"]>();
  const [before, after] = ["/ByteRange 1", "/ByteRange 2"].map((text) => new TextEncoder().encode(text));
  if (!before || !after) throw new Error("No PDFs.");
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe bytes={before} onShow={onShow} />));
  await act(async () => root.render(<Probe bytes={after} onShow={onShow} />));
  await act(async () => checking.get(after)?.([{ signer: "Neu" }]));
  await act(async () => checking.get(before)?.([{ signer: "Alt" }]));
  expect(onShow).toHaveBeenLastCalledWith([{ signer: "Neu" }]);
  await act(async () => root.unmount());
});
