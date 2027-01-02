import type { FileNode } from "@schreibzeug/files-api";
import {
  createContext,
  type DragEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useState,
} from "react";
import { type Target, useBulkActions } from "./bulk-actions";
import type { TableContext } from "./table-notice";
import { hasFiles } from "./use-upload";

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
  nodes,
  messages,
  children,
}: {
  /** Was die Liste gerade zeigt. */
  nodes: readonly FileNode[];
  messages: RefObject<TableContext | null>;
  children: ReactNode;
}) => {
  const [dragged, setDragged] = useState<readonly FileNode[] | null>(null);
  const { move } = useBulkActions();
  const end = () => setDragged(null);
  // Hat die angefasste Zeile die Liste verlassen, kommt kein `dragend`. Zeigerereignisse gibt es erst nach dem Ziehen
  // wieder (HTML, Drag-and-drop processing model).
  useEffect(() => {
    if (!dragged) return;
    const over = () => setDragged(null);
    window.addEventListener("pointermove", over);
    return () => window.removeEventListener("pointermove", over);
  }, [dragged]);
  const drop = (target: Target) => {
    // Was die Liste seit dem Anfassen verlassen hat, etwa in einem anderen Fenster verschoben, bleibt, wo es nun ist.
    const moving = (dragged ?? []).filter((each) => nodes.some(({ id }) => id === each.id));
    if (moving.length > 0 && messages.current) void move(messages.current, moving, target);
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
      if (hasFiles(event)) return;
      event.preventDefault();
      show(event);
    },
    onDragOver: (event: DragEvent) => {
      if (hasFiles(event)) return;
      if (allowed) event.preventDefault();
      show(event);
    },
    // Auch von Zelle zu Zelle; ob das Ziel verlassen ist, sagt der Ort (`relatedTarget` war in Chromium hier leer).
    onDragLeave: (event: DragEvent) => {
      if (!isInside(event)) setOver(null);
    },
    // Eine Datei vom Rechner lädt die Seite hoch (use-upload.ts), auch wenn das Ziehen davor noch nicht zu Ende ist.
    onDrop: (event: DragEvent) => {
      if (hasFiles(event)) return drag.end();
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
