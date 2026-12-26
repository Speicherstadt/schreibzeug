import type { MissingImage } from "@schreibzeug/editor-core";
import { useEffect } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

export type PasteSource = {
  onImagesMissing: (listener: (missing: MissingImage[]) => void) => () => void;
  /** Ob Platzhalter für Bilder darin stehen, die sich nicht anzeigen lassen. */
  hidesPictures?: boolean;
};

const textOf = (missing: MissingImage): string => {
  switch (missing.reason) {
    case "foreign":
      return m.use_missing_images_foreign();
    case "unreadable":
      return m.use_missing_images_unreadable();
    case "unsupported":
      return m.use_insert_image_failed({ reason: m.errors_not_an_image() });
    case "tooLarge":
      return m.use_insert_image_failed({ reason: m.errors_file_too_large() });
    case "readOnly":
      return m.use_missing_images_read_only();
    case "disconnected":
      return m.use_missing_images_disconnected();
    case "failed":
      return m.use_insert_image_failed({ reason: messageOf(missing.error) });
  }
};

/** Jeder Grund einmal, auch wenn er für mehrere Bilder gilt. */
export const missingImagesText = (missing: MissingImage[]): string =>
  [...new Set(missing.map(textOf))].join(" ");

/**
 * Sagt, warum Bilder aus eingefügtem oder hineingezogenem Inhalt fehlen, und nach dem Öffnen, dass die Platzhalter im
 * Dokument für Bilder stehen, die beim Speichern darin bleiben.
 */
export const useMissingImages = (editor: PasteSource | null, notify: (message: string) => void): void =>
  useEffect(() => {
    if (editor?.hidesPictures) notify(m.use_missing_images_hidden());
    return editor?.onImagesMissing((missing) => notify(missingImagesText(missing)));
  }, [editor, notify]);
