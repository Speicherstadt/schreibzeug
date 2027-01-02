import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../account/context";
import { ANSWER_MS, answerMayClose, inDesktopApp, type MayClose } from "../desktop";
import { m } from "../paraglide/messages";
import { type Confirmation, ConfirmDialog } from "../ui/confirm-dialog";
import { missedOf, takeMissed, useHasMissed } from "./missed-failures";
import { abortUploads, isUploading, useIsUploading } from "./uploads";

const stillUploading = (): Confirmation => ({
  title: m.uploads_hold_title(),
  text: m.uploads_hold_text(),
  confirm: m.uploads_hold_leave(),
  cancel: m.leave_dialog_stay(),
  primary: "cancel",
});

const notAllDone = (text: string): Confirmation => ({
  title: m.uploads_hold_failed_title(),
  text,
  confirm: m.uploads_hold_leave(),
  cancel: m.leave_dialog_stay(),
  primary: "cancel",
});

/**
 * Hält das Fenster auf jeder Seite, solange etwas hochlädt: Mit ihm ginge der Rest verloren. Im Browser fragt der
 * Browser, in der Desktop-App ein Dialog (wie account/waiting-text.tsx). Kommt alles an, während er fragt, geht das
 * Fenster zu, wie gewünscht. Scheitert etwas, sagt er es; ebenso, was noch niemand las, weil keine Liste offen war
 * (missed-failures.ts). Nach „Bleiben“ steht es in der nächsten.
 */
export const UploadsHold = () => {
  const { session } = useAccount();
  const queryClient = useQueryClient();
  const isHeld = useIsUploading();
  const hasMissed = useHasMissed();
  const [isAsking, setIsAsking] = useState(false);
  const stayedAt = useRef<number | null>(null);
  /** Nach „Bleiben“ antwortet die Seite noch kurz, auch wenn inzwischen alles da ist: Alle, die fragen, sollen es erfahren. */
  const [isStaying, setIsStaying] = useState(false);

  /** Was die angemeldete Person noch nicht gelesen hat; ohne Anmeldung niemandem gezeigt. */
  const unread = () => {
    const userId = queryClient.getQueryData(session.queryKey)?.id;
    return userId ? missedOf(userId) : [];
  };
  const mayClose = useRef<() => MayClose>(() => true);
  mayClose.current = () => {
    if (stayedAt.current !== null && performance.now() - stayedAt.current <= ANSWER_MS) return "stays";
    if (!isUploading() && unread().length === 0) return true;
    setIsAsking(true);
    return "asking";
  };
  const isAnswering = isHeld || hasMissed || isStaying;
  useEffect(
    () => (isAnswering && inDesktopApp() ? answerMayClose(() => mayClose.current()) : undefined),
    [isAnswering],
  );
  useEffect(() => {
    if (!isStaying) return;
    const timer = setTimeout(() => setIsStaying(false), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [isStaying]);

  useEffect(() => {
    if (!isHeld) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isHeld]);

  const failures = hasMissed ? unread() : [];
  const isOver = !isHeld && failures.length === 0;
  // Die Frage ist vorbei, nicht nur verdeckt: Sonst ginge sie beim nächsten Hochladen von selbst wieder auf.
  useEffect(() => {
    if (isOver) setIsAsking(false);
  }, [isOver]);

  const asked = isHeld ? stillUploading() : notAllDone(failures.map(({ text }) => text).join(" "));
  return (
    <ConfirmDialog
      asked={isAsking && !isOver ? asked : null}
      // Dass er zu ist, meldet der Browser auch nach einem Knopf: Das ist keine zweite Antwort.
      onCancel={() => {
        if (!isAsking || isOver) return;
        stayedAt.current = performance.now();
        setIsStaying(true);
        setIsAsking(false);
      }}
      onConfirm={() => {
        // Wirklich, nicht nur als Antwort: Bleibt das Fenster doch offen, fragt es sonst entweder ständig oder nie.
        const userId = queryClient.getQueryData(session.queryKey)?.id;
        abortUploads();
        if (userId && !isHeld) takeMissed(userId);
        setIsAsking(false);
      }}
    />
  );
};
