import type { PageCommands } from "@schreibzeug/editor-core";
import { type ReactNode, useRef } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";
import { inEditor, readPicked } from "./in-editor";
import { MIME } from "./opened-file";
import { pagesLabel } from "./pdf-menus";
import type { EditorViewProps } from "./props";

/** "%PDF" at the start: what PDF readers check before they read a file. */
const isPdf = (bytes: Uint8Array) =>
  bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

const baseName = (name: string) => name.replace(/\.pdf$/i, "");

export type PageFiles = {
  /** "PDF anhängen …": asks for a PDF on the computer. */
  append: () => void;
  /** "Als neues PDF speichern"; null where no file can be made. */
  extract: (() => void) | null;
  /** The hidden file input "append" opens. */
  input: ReactNode;
};

/**
 * Pages between files (docs/internals/pdf-editor.md): the pages of a PDF from the computer appended at the end, and the
 * selected pages saved as a PDF of their own beside this one.
 */
export const usePageFiles = ({
  pages,
  name,
  onCreateFile,
  notify,
}: {
  pages: PageCommands | null;
  name: string;
  onCreateFile: EditorViewProps["onCreateFile"];
  notify: (message: string) => void;
}): PageFiles => {
  const appendInput = useRef<HTMLInputElement>(null);

  const appendPdf = async (picked: File) => {
    const bytes = await readPicked(picked).catch((error: unknown) =>
      notify(m.in_editor_picked_failed({ name: picked.name, error: messageOf(error) })),
    );
    if (!bytes) return;
    if (!isPdf(bytes)) return notify(m.pdf_view_not_pdf({ name: picked.name }));
    pages?.append(bytes, "end", {
      onWait: () => notify(m.pdf_view_append_waits({ name: picked.name })),
      onEnded: () => notify(m.pdf_view_append_ended({ name: picked.name })),
    });
  };
  const extract =
    pages && onCreateFile
      ? async () => {
          const selected = pages.selected();
          const label = pagesLabel(selected);
          try {
            const bytes = await inEditor(() => pages.extract());
            const saved = await onCreateFile(`${baseName(name)} – ${label}.pdf`, bytes, MIME.pdf);
            notify(m.pdf_view_pages_saved({ pages: label, name: saved }));
          } catch (error) {
            const failed =
              selected.length === 1 ? m.pdf_view_pages_failed_one : m.pdf_view_pages_failed_other;
            notify(failed({ pages: label, error: messageOf(error) }));
          }
        }
      : null;

  return {
    append: () => appendInput.current?.click(),
    extract: extract && (() => void extract()),
    input: (
      <input
        ref={appendInput}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        data-testid="append-pdf-input"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) void appendPdf(picked);
        }}
      />
    ),
  };
};
