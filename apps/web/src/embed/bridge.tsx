import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";
import { useAccount } from "../account/context";
import { isTypingTarget } from "../lib/keys";
import { rememberPerson } from "../lib/last-person";
import { textDrafts } from "../lib/text-drafts";
import type { Embed } from "./embed";
import { isAppPath, isKontextShortcut, readMessage } from "./messages";

const EmbedContext = createContext<Embed | null>(null);

export const EmbedProvider = ({ embed, children }: { embed: Embed; children: ReactNode }) => (
  <EmbedContext.Provider value={embed}>{children}</EmbedContext.Provider>
);

export const useEmbed = (): Embed => {
  const embed = useContext(EmbedContext);
  if (!embed) throw new Error("useEmbed needs an EmbedProvider");
  return embed;
};

/** Light or dark as Kontext shows it, from now on instead of the device's setting (public/theme.js). */
const applyTheme = (theme: "light" | "dark") => {
  const root = document.documentElement;
  root.dataset.themeSource = "kontext";
  root.dataset.theme = theme;
};

/**
 * The talk with Kontext while embedded: which page is shown, Kontext's theme, its back button and
 * links, its sign-out, and its module keys pressed here. Mounted once inside the router.
 */
export const EmbedBridge = () => {
  const embed = useEmbed();
  const router = useRouter();
  const account = useAccount();
  const queryClient = useQueryClient();
  const href = useRouterState({ select: (state) => state.location.href });
  useReportUnsaved(useSyncExternalStore(textDrafts.subscribe, textDrafts.isInWindow));

  useEffect(() => {
    if (embed.embedded) embed.post({ source: "schreibzeug", type: "ready" });
  }, [embed]);

  useEffect(() => {
    if (embed.embedded) embed.post({ source: "schreibzeug", type: "route", path: href });
  }, [embed, href]);

  useEffect(() => {
    const { origin } = embed;
    if (!origin) return;
    const receive = (event: MessageEvent) => {
      const message = readMessage(event, { origin, parent: window.parent });
      if (!message) return;
      if (message.type === "theme") applyTheme(message.theme);
      else if (message.type === "navigate" && isAppPath(message.path)) router.history.push(message.path);
      else if (message.type === "logout") {
        embed.signedOut();
        void account
          .signOut()
          .catch(() => undefined)
          .then(() => {
            embed.post({ source: "schreibzeug", type: "signed-out" });
            queryClient.clear();
            rememberPerson(null);
            return router.navigate({ to: "/login" });
          })
          // Erst jetzt: Ein offener Editor gab seinen Text eben noch ab (editor/use-unsaved-text.ts).
          .then(textDrafts.forget);
      }
    };
    const forward = (event: KeyboardEvent) => {
      // A field the keys belong to, not Kontext.
      if (isTypingTarget(event.target) || !isKontextShortcut(event)) return;
      embed.post({ source: "schreibzeug", type: "shortcut", key: event.key });
    };
    window.addEventListener("message", receive);
    window.addEventListener("keydown", forward);
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener("keydown", forward);
    };
  }, [embed, router, account, queryClient]);

  return null;
};

/** Tells Kontext the name of the open document, and that none is open when the page goes. */
export const useReportTitle = (title: string) => {
  const embed = useEmbed();
  useEffect(() => {
    if (!embed.embedded) return;
    embed.post({ source: "schreibzeug", type: "title", title });
    return () => embed.post({ source: "schreibzeug", type: "title", title: null });
  }, [embed, title]);
};

/** Wer etwas hat, das der Server noch nicht hat: der offene Editor, und Text, der auf die Anmeldung wartet. */
const unsavedIn = new Set<symbol>();

/**
 * Tells Kontext whether there are changes the server does not have yet. Gibt der Editor seinen Text an die
 * Anmeldung weiter, meldet sich der eine ab und der andere an: Erst danach erfährt Kontext, was gilt.
 */
export const useReportUnsaved = (unsaved: boolean) => {
  const embed = useEmbed();
  useEffect(() => {
    if (!embed.embedded) return;
    const report = () =>
      setTimeout(() => embed.post({ source: "schreibzeug", type: "unsaved", unsaved: unsavedIn.size > 0 }));
    const self = Symbol("unsaved");
    if (unsaved) unsavedIn.add(self);
    report();
    return () => {
      unsavedIn.delete(self);
      report();
    };
  }, [embed, unsaved]);
};
