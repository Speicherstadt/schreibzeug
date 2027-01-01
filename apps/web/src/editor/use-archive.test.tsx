import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useArchive } from "./use-archive";
import { usePdf } from "./use-pdf";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQueryClient: () => ({}),
}));
vi.mock("../api/context", () => ({
  useFiles: () => ({ info: { mode: "server", archive: { name: "Ablage" } }, queries: {}, commands: {} }),
}));
vi.mock("./archive-dialog", () => ({ ArchiveDialog: () => null }));

type Source = { exportPdf: (() => Promise<Uint8Array>) | null } | null;

type Offered = { archive: boolean; pdf: boolean };
type ProbeProps = { editor: Source; readOnly: boolean; onSeen: (offered: Offered) => void };

const save = async () => true;
const Probe = ({ editor, readOnly, onSeen }: ProbeProps) => {
  const { item } = useArchive({ fileId: "1", name: "a", readOnly, editor, unsaved: false, save });
  const pdf = usePdf(editor, "a", () => {});
  onSeen({ archive: item !== null, pdf: pdf !== null });
  return null;
};

it.each<{ when: string; editor: Source; readOnly: boolean; offered: Offered }>([
  { when: "while it loads", editor: null, readOnly: false, offered: { archive: true, pdf: true } },
  {
    when: "with a PDF",
    editor: { exportPdf: async () => new Uint8Array() },
    readOnly: false,
    offered: { archive: true, pdf: true },
  },
  {
    when: "in an editor without a PDF",
    editor: { exportPdf: null },
    readOnly: false,
    offered: { archive: false, pdf: false },
  },
  { when: "to look at only", editor: null, readOnly: true, offered: { archive: false, pdf: true } },
])("offers archive and PDF $when", async ({ editor, readOnly, offered }) => {
  const onSeen = vi.fn();
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe editor={editor} readOnly={readOnly} onSeen={onSeen} />));
  expect(onSeen).toHaveBeenLastCalledWith(offered);
  await act(async () => root.unmount());
});
