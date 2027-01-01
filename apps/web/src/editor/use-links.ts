import type { LinkCommands, LinkDraft } from "@schreibzeug/editor-core";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";

type LinkSource = {
  links: LinkCommands;
  onLinkRequest: (listener: () => void) => () => void;
  onLinkOpen: (listener: (url: string) => void) => () => void;
};

/**
 * Nur Adressen, die der Browser als Seite oder Mail öffnet; in einem Dokument kann alles stehen. Auf eine
 * ungültige wie „https://“ wirft `window.open` einen Fehler, und die Engine gälte als ausgefallen.
 */
const isOpenable = (url: string): boolean => /^(https?:\/\/|mailto:)/i.test(url) && URL.canParse(url);

/** Opens an address of a link in a new tab, without giving the page a handle on Schreibzeug. */
export const openLink = (url: string): void => {
  if (isOpenable(url)) window.open(url, "_blank", "noopener,noreferrer");
};

/** Öffnet, worauf im Dokument geklickt wurde, auch für wen, der nur ansehen darf. */
export const useLinkOpening = (editor: Pick<LinkSource, "onLinkOpen"> | null) => {
  useEffect(() => editor?.onLinkOpen(openLink), [editor]);
};

/**
 * The link dialog: from the menu, the toolbar or Strg+K in the document; and Strg+click on a link
 * opens its address. Someone who may only look can follow links but not make them.
 */
export const useLinks = (editor: LinkSource | null, readOnly: boolean, notify: (message: string) => void) => {
  const [draft, setDraft] = useState<LinkDraft | null>(null);

  const request = () => {
    if (!editor || readOnly) return;
    const next = editor.links.draft();
    if (next) setDraft(next);
    else notify(m.use_links_not_here());
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribes once per editor; request reads the latest editor
  useEffect(() => {
    if (!editor) return;
    return editor.onLinkRequest(request);
  }, [editor, readOnly]);
  useLinkOpening(editor);

  return { draft, request, close: () => setDraft(null) };
};
