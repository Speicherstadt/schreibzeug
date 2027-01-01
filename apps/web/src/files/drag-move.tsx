import type { FileNode } from "@schreibzeug/files-api";
import { createContext, type DragEvent, type ReactNode, type RefObject, useContext, useState } from "react";
import { type Target, useBulkActions } from "./bulk-actions";
import type { TableContext } from "./table-notice";

type DragMoveContext = {
  dragged: readonly FileNode[] | null;
  start: (nodes: readonly FileNode[]) => void;
  end: () => void;
  drop: (target: Target) => void;
};

const DragMove = createContext<DragMoveContext | null>(null);

export const useDragMove = () => useContext(DragMove);

/** Zeilen auf dem Weg in einen anderen Ordner, für die Tabelle und den Pfad darüber (folder-page.tsx). */
export const DragMoveProvider = ({
  messages,
  children,
}: {
  messages: RefObject<TableContext | null>;
  children: ReactNode;
}) => {
  const [dragged, setDragged] = useState<readonly FileNode[] | null>(null);
  const { move } = useBulkActions();
  const end = () => setDragged(null);
  const drop = (target: Target) => {
    if (dragged && messages.current) void move(messages.current, dragged, target);
    end();
  };
  return <DragMove value={{ dragged, start: setDragged, end, drop }}>{children}</DragMove>;
};

/** Ob `target` nimmt, was darüber ist (`ready`), oder ablehnt. */
type DropState = "ready" | "refused";

const isInside = ({ clientX, clientY, currentTarget }: DragEvent) => {
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return clientX > left && clientX < right && clientY > top && clientY < bottom;
};

/**
 * Macht eine Ordnerzeile oder einen Teil des Pfads zum Ziel. Lehnt es ab, zeigen es der Rahmen (`DROP_LOOK`) und der
 * Zeiger, und es geht nichts an den Server. Eine gezogene Zeile ist selbst kein Ziel.
 */
export const useDropTarget = (target: Target, allows: () => boolean) => {
  const drag = useDragMove();
  // Gilt nur für dieses Ziehen: Endet es auf einem Ziel, das ablehnt, kommt dort kein Ereignis mehr, das ihn löscht.
  const [over, setOver] = useState<{ dragged: readonly FileNode[]; state: DropState } | null>(null);
  if (!drag?.dragged || drag.dragged.some(({ id }) => id === target.id)) return {};
  const { dragged } = drag;
  const allowed = allows();
  const show = (event: DragEvent) => {
    event.dataTransfer.dropEffect = allowed ? "move" : "none";
    const state = allowed ? "ready" : "refused";
    // `dragover` kommt viele Male in der Sekunde.
    setOver((last) => (last?.dragged === dragged && last.state === state ? last : { dragged, state }));
  };
  return {
    "data-drop": over?.dragged === dragged ? over.state : undefined,
    // Auch wer ablehnt, nimmt `dragenter` an: Sonst meldet der Browser alles Weitere der Seite statt diesem Element
    // (HTML, Drag-and-drop processing model), und die Ablehnung wäre nie zu sehen.
    onDragEnter: (event: DragEvent) => {
      event.preventDefault();
      show(event);
    },
    onDragOver: (event: DragEvent) => {
      if (allowed) event.preventDefault();
      show(event);
    },
    // Auch von Zelle zu Zelle; ob das Ziel verlassen ist, sagt der Ort (`relatedTarget` war in Chromium hier leer).
    onDragLeave: (event: DragEvent) => {
      if (!isInside(event)) setOver(null);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(null);
      if (allowed) drag.drop(target);
    },
  };
};

/** Ein Rahmen, wo die Zeilen hinkämen; gestrichelt in `--danger`, wo sie nicht hindürfen. */
export const DROP_LOOK =
  "data-drop:outline-2 data-drop:-outline-offset-2 data-[drop=ready]:bg-[var(--docx-muted)] " +
  "data-[drop=ready]:outline-[var(--docx)] data-[drop=refused]:outline-dashed data-[drop=refused]:outline-[var(--danger)]";
