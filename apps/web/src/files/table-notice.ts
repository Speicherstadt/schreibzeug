import { createContext, type RefObject, useContext } from "react";
import type { SortList } from "./sort";

/**
 * How a message about the list is given: `said` only to a screen reader (the new order, which the
 * arrows already show), `shown` also on the page (a copy, which may land in another folder),
 * `error` on the page as an alert that stays until it is closed or the next action succeeds.
 */
export type NoticeLook = "said" | "shown" | "error";
/**
 * `stays`: bei einem Fehler die Zeile, die nun doch bleibt (zu `leaving`); dorthin führt „Schließen“ zurück.
 * `back`: wohin es stattdessen führt, wenn der Fehler die ganze Liste betrifft und keine Zeile.
 */
export type Notice = {
  text: string;
  look: NoticeLook;
  stays?: string;
  back?: RefObject<HTMLElement | null>;
};

/**
 * What a row tells its table (node-table.tsx): a message for the line above the table, seen and
 * heard even when the row is gone or its buttons are faded out, and that a node is about to leave
 * the list, so the focus then goes on to the next row instead of the top of the page (an error
 * after it keeps the row, and the focus where it is).
 */
export type TableContext = {
  list: SortList;
  announce: (notice: Notice) => void;
  leaving: (id: string) => void;
  /** An action of a row, or emptying the trash, went through: an earlier failure no longer applies. */
  succeeded: () => void;
};

export const TableNotice = createContext<TableContext>({
  list: "folder",
  announce: () => {},
  leaving: () => {},
  succeeded: () => {},
});

export const useTableNotice = () => useContext(TableNotice);
