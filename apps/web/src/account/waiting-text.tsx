import { useLocation } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { answerMayClose, inDesktopApp } from "../desktop";
import { textDrafts } from "../lib/text-drafts";
import { m } from "../paraglide/messages";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { useNotice } from "../ui/use-notice";

/** So lange gilt „Bleiben“ für alle, die gerade fragen: das Fenster und das Ende der App (use-save-before-close.ts). */
const STAYS_MS = 1_000;

/**
 * Ob der Dialog offen ist. Solange geht die Seite nicht zum anderen Dienst (lib/text-drafts.ts `hold`), und danach
 * erst, wenn alle, die fragen, die Antwort haben: Von einer Seite, die geht, bekommt die App unter Linux keine mehr
 * (apps/desktop src-tauri/src/asking.rs) und schlösse das Fenster auch nach „Bleiben“.
 */
const useQuestion = () => {
  const [isAsking, setIsAsking] = useState(false);
  const release = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const letGo = useCallback(() => {
    clearTimeout(timer.current);
    release.current?.();
    release.current = null;
  }, []);
  const ask = useCallback(() => {
    clearTimeout(timer.current);
    release.current ??= textDrafts.hold();
    setIsAsking(true);
  }, []);
  const close = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(letGo, STAYS_MS);
    setIsAsking(false);
  }, [letGo]);
  useEffect(() => letGo, [letGo]);
  return { isAsking, ask, close };
};

/**
 * Hält das Fenster, solange ungespeicherter Text auf die Anmeldung wartet (lib/text-drafts.ts): auf der
 * Anmeldeseite, auf jeder anderen Seite ohne Sitzung und danach, bis die Datei offen ist und ihn übernimmt.
 * Im Browser fragt der Browser, in der Desktop-App ein Dialog: Sie schließt Fenster, ohne `beforeunload` zu
 * fragen, und fragt dafür vorher die Seite.
 */
export const WaitingText = () => {
  const isInWindow = useSyncExternalStore(textDrafts.subscribe, textDrafts.isInWindow);
  const name = useSyncExternalStore(textDrafts.subscribe, textDrafts.fileName);
  const { isAsking, ask, close } = useQuestion();
  const stayedAt = useRef<number | null>(null);

  useEffect(() => {
    if (!isInWindow) return;
    // Im Augenblick gefragt: Der Weg über einen anderen Dienst nimmt den Text mit.
    const warn = (event: BeforeUnloadEvent) => {
      if (textDrafts.isWaiting()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    const stopAnswering = inDesktopApp()
      ? answerMayClose(() => {
          if (!textDrafts.isInWindow()) return true;
          if (stayedAt.current !== null && performance.now() - stayedAt.current <= STAYS_MS) return "stays";
          ask();
          return "asking";
        })
      : undefined;
    return () => {
      window.removeEventListener("beforeunload", warn);
      stopAnswering?.();
      close();
    };
  }, [isInWindow, ask, close]);

  const stay = () => {
    stayedAt.current = performance.now();
    close();
  };
  return (
    <ConfirmDialog
      asked={
        isAsking
          ? {
              title: m.leave_dialog_title(),
              text: name ? m.waiting_text_named({ name }) : m.waiting_text_unnamed(),
              confirm: m.leave_dialog_leave(),
              cancel: m.leave_dialog_stay(),
              primary: "cancel",
            }
          : null
      }
      // Dass er zu ist, meldet der Browser auch nach einem Knopf: Das ist keine zweite Antwort.
      onCancel={() => isAsking && stay()}
      onConfirm={textDrafts.forget}
    />
  );
};

/**
 * Sagt an, was die Anmeldeseite über wartenden Text zeigt (login-page.tsx). Die Zeile gehört dem Rahmen aller Seiten
 * und ist vorher schon da: Die Anmeldeseite kommt zusammen mit dem Text, und eine Region darin bliebe oft stumm
 * (WCAG 4.1.3). Nach einigen Sekunden ist sie wieder leer, sonst käme der Text beim Durchlesen zweimal.
 */
export const WaitingTextStatus = () => {
  const isInWindow = useSyncExternalStore(textDrafts.subscribe, textDrafts.isInWindow);
  const isSigningIn = useLocation({ select: ({ pathname }) => pathname === "/login" });
  const [notice, setNotice] = useNotice();
  const isShown = isInWindow && isSigningIn;
  useEffect(() => setNotice(isShown ? m.login_page_waiting_text() : null), [isShown, setNotice]);
  return (
    <p role="status" className="sr-only">
      {notice}
    </p>
  );
};
