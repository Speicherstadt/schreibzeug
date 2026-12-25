import { type LucideIcon, Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";

type HistoryButtonProps = { label: string; icon: LucideIcon; off: boolean; onClick: () => void };

/**
 * Sperrt er sich unter dem Fokus (nichts mehr rückgängig zu machen), bleibt er stehen wie ein Knopf, der
 * sendet; ganz `disabled` ist er erst, wenn der Fokus weitergeht.
 */
const HistoryButton = ({ label, icon: Icon, off, onClick }: HistoryButtonProps) => {
  const [focused, setFocused] = useState(false);
  return (
    <Button
      variant="ghost"
      aria-label={label}
      disabled={off && !focused}
      // `undefined` statt `false`: Er sendet nichts, gehaltenes Enter nimmt Schritt für Schritt zurück.
      busy={(off && focused) || undefined}
      onFocus={() => setFocused(true)}
      // Verliert nur das Fenster den Fokus, bleibt der Knopf das aktive Element.
      onBlur={({ currentTarget }) => setFocused(document.activeElement === currentTarget)}
      onClick={onClick}
    >
      <Icon size={16} />
    </Button>
  );
};

type UndoRedoProps = {
  /** Was der Editor über den Verlauf sagt. */
  history: { canUndo: boolean; canRedo: boolean };
  disabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

/** „Rückgängig“ und „Wiederholen“, in jeder Werkzeugleiste vorn. */
export const UndoRedo = ({ history, disabled, onUndo, onRedo }: UndoRedoProps) => (
  <>
    <HistoryButton label={m.common_undo()} icon={Undo2} off={disabled || !history.canUndo} onClick={onUndo} />
    <HistoryButton label={m.common_redo()} icon={Redo2} off={disabled || !history.canRedo} onClick={onRedo} />
  </>
);
