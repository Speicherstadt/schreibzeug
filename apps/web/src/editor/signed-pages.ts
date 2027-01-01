import type { ShownPage } from "@schreibzeug/pdf-sign";
import { ownFailure } from "../api/client";
import { sayRefusal } from "../api/errors";
import { m } from "../paraglide/messages";
import { loadPdfSign } from "./digital-signature";

/** Die Seiten, wie ein Leser sie zeigt; ein PDF, das sich gar nicht lesen lässt, meldet pdf-sign als Ausnahme. */
export const pagesOf = async (bytes: Uint8Array): Promise<ShownPage[]> => {
  const { shownPages } = await loadPdfSign();
  const shown = await shownPages(bytes).catch(() => {
    throw ownFailure(m.use_signature_requests_unreadable());
  });
  if (!shown.ok) throw ownFailure(sayRefusal(shown));
  return shown.value;
};
