import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { answerMayClose, inDesktopApp, type MayClose } from "../desktop";
import type { Leaving } from "./use-leave-after-save";

/**
 * So lange nach seinem Ende beantwortet ein Versuch die Fragen der App; sie fragt alle 20 ms (asking.rs POLL).
 * Später gilt jede als neue: Das Fenster blieb offen.
 */
const ANSWER_MS = 1_000;

const ANSWERS = { free: true, saving: false, failed: "asking", slow: "slow" } as const;

/**
 * Speichert, bevor die Desktop-App das Fenster schließt, endet oder einen anderen Ordner zeigt. Sie
 * fragt dann nicht nach `beforeunload`, sondern vorher die Seite, immer wieder (apps/desktop
 * src-tauri/src/asking.rs). Auf die erste Frage speichert der Editor wie beim Verlassen und fragt die Person in
 * demselben Dialog, wenn es scheitert (use-leave-after-save.ts). Geht sie ohne Speichern, verlässt er das Dokument:
 * Solange er offen wäre, wartete der lokale Server auf sein Speichern.
 */
export const useSaveBeforeClose = ({ request }: Pick<Leaving, "request">): void => {
  const router = useRouter();
  /** Wann die Person ohne Speichern gegangen ist. */
  const leftAt = useRef(0);
  const ended = useRef<{ answer: MayClose; at: number } | null>(null);

  useEffect(() => {
    if (!inDesktopApp()) return;
    const end = (answer: MayClose) => () => {
      ended.current = { answer, at: performance.now() };
    };
    const closing = {
      go: () => {
        leftAt.current = performance.now();
        router.history.push("/", undefined, { ignoreBlocker: true });
      },
      onSaved: end(true),
      onStay: end("stays"),
    };
    return answerMayClose(() => {
      // Schon auf dem Weg hinaus, der Editor steht aber noch da: Ein neuer Versuch fragte noch einmal. Ohne Netz
      // käme die nächste Seite nie (router.tsx `beforeLoad`), und das Fenster ließe sich nicht schließen.
      if (router.state.status === "pending") return performance.now() - leftAt.current > ANSWER_MS;
      const last = ended.current;
      const isRecent = last !== null && performance.now() - last.at <= ANSWER_MS;
      // Das Fenster und das Ende der App können beide fragen: Beide erfahren, dass die Person bleibt.
      if (isRecent && last.answer === "stays") return last.answer;
      ended.current = null;
      return isRecent ? last.answer : ANSWERS[request(closing)];
    });
  }, [router, request]);
};
