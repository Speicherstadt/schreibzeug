import { useEffect, useRef, useState } from "react";
import { ANSWER_MS, answerMayClose, inDesktopApp, type MayClose } from "../desktop";
import { m } from "../paraglide/messages";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { failedUploads, isUploading, useIsUploading } from "./uploads";

type Answer = { mayClose: true | "stays"; at: number };

/**
 * Hält das Fenster auf jeder Seite, solange etwas hochlädt: Mit ihm ginge der Rest verloren. Im Browser fragt der
 * Browser, in der Desktop-App ein Dialog (wie account/waiting-text.tsx). Kommt alles an, während er fragt, geht das
 * Fenster zu, wie gewünscht; scheitert dabei etwas, bleibt es offen, damit die Meldung zu lesen ist.
 */
export const UploadsHold = () => {
  const isHeld = useIsUploading();
  const [isAsking, setIsAsking] = useState(false);
  /** Die letzte Antwort gilt nur kurz: Blieb das Fenster danach offen, ist jede Frage eine neue. */
  const answered = useRef<Answer | null>(null);
  /** Wie viele gescheitert waren, als der Dialog aufging. */
  const failedBefore = useRef<number | null>(null);

  const recentAnswer = () =>
    answered.current && performance.now() - answered.current.at <= ANSWER_MS
      ? answered.current.mayClose
      : null;
  const answer = (mayClose: Answer["mayClose"]) => {
    answered.current = { mayClose, at: performance.now() };
    failedBefore.current = null;
    setIsAsking(false);
    return mayClose;
  };

  const ask = useRef<() => MayClose>(() => true);
  ask.current = () => {
    const recent = recentAnswer();
    if (recent) return recent;
    if (!isUploading())
      return failedBefore.current !== null && failedUploads() > failedBefore.current ? answer("stays") : true;
    failedBefore.current ??= failedUploads();
    setIsAsking(true);
    return "asking";
  };
  useEffect(() => (inDesktopApp() ? answerMayClose(() => ask.current()) : undefined), []);

  const warn = useRef((_event: BeforeUnloadEvent) => {});
  warn.current = (event) => {
    // „Trotzdem schließen“ ist schon die Antwort: Der Browser fragt nicht noch einmal.
    if (recentAnswer() !== true) event.preventDefault();
  };
  useEffect(() => {
    if (!isHeld) return;
    // Ein neues Hochladen: Was vorher geantwortet wurde, galt nicht ihm.
    answered.current = null;
    const onLeave = (event: BeforeUnloadEvent) => warn.current(event);
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [isHeld]);

  return (
    <ConfirmDialog
      asked={
        isAsking && isHeld
          ? {
              title: m.uploads_hold_title(),
              text: m.uploads_hold_text(),
              confirm: m.uploads_hold_leave(),
              cancel: m.leave_dialog_stay(),
              primary: "cancel",
            }
          : null
      }
      // Dass er zu ist, meldet der Browser auch nach einem Knopf: Das ist keine zweite Antwort.
      onCancel={() => isAsking && isHeld && answer("stays")}
      onConfirm={() => answer(true)}
    />
  );
};
