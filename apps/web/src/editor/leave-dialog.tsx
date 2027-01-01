import { m } from "../paraglide/messages";
import { ConfirmDialog } from "../ui/confirm-dialog";
import type { Leaving } from "./use-leave-after-save";

const TEXT = { failed: m.leave_dialog_failed, slow: m.leave_dialog_slow };

/**
 * Fragt, wer gehen will und dessen Eingabe nicht gespeichert ist: bleiben oder ohne sie gehen
 * (use-leave-after-save.ts). Gelingt das Speichern, während er offen ist, geht es ohne Antwort weiter.
 */
export const LeaveDialog = ({
  leaving,
  reason,
}: {
  leaving: Omit<Leaving, "request">;
  reason: string | null;
}) => {
  const { question, stay, leave } = leaving;
  return (
    <ConfirmDialog
      asked={
        question && {
          title: m.leave_dialog_title(),
          text: TEXT[question](),
          confirm: m.leave_dialog_leave(),
          cancel: m.leave_dialog_stay(),
          primary: "cancel",
        }
      }
      failure={question === "failed" ? (reason ?? undefined) : undefined}
      // Dass er zu ist, meldet der Browser erst später, auch nach einem Knopf: Das ist keine zweite Antwort und
      // beendete sonst schon das nächste „Zurück“.
      onCancel={() => question && stay()}
      onConfirm={leave}
    />
  );
};
