import { useEffect, useRef, useState } from "react";
import { answerMayClose, inDesktopApp, STAYS_MS } from "../desktop";
import { m } from "../paraglide/messages";
import { ConfirmDialog } from "../ui/confirm-dialog";
import { useIsUploading } from "./uploads";

/**
 * Hält das Fenster auf jeder Seite, solange etwas hochlädt: Mit ihm ginge der Rest verloren. Im Browser fragt der
 * Browser, in der Desktop-App ein Dialog (wie account/waiting-text.tsx). Ist alles da, während er fragt, geht das
 * Fenster zu, wie gewünscht.
 */
export const UploadsHold = () => {
  const isUploading = useIsUploading();
  const [isAsking, setIsAsking] = useState(false);
  const stayedAt = useRef<number | null>(null);
  const isLeaving = useRef(false);

  useEffect(() => {
    if (!isUploading) return;
    isLeaving.current = false;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    const stopAnswering = inDesktopApp()
      ? answerMayClose(() => {
          if (isLeaving.current) return true;
          if (stayedAt.current !== null && performance.now() - stayedAt.current <= STAYS_MS) return "stays";
          setIsAsking(true);
          return "asking";
        })
      : undefined;
    return () => {
      window.removeEventListener("beforeunload", warn);
      stopAnswering?.();
      setIsAsking(false);
    };
  }, [isUploading]);

  return (
    <ConfirmDialog
      asked={
        isAsking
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
      onCancel={() => {
        if (!isAsking) return;
        stayedAt.current = performance.now();
        setIsAsking(false);
      }}
      onConfirm={() => {
        isLeaving.current = true;
        setIsAsking(false);
      }}
    />
  );
};
