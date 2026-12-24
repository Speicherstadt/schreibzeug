import { createContext, useContext } from "react";
import { isApiFailure } from "../api/client";

/**
 * How a message about the list is given: `said` only to a screen reader (the new order, which the
 * arrows already show), `shown` also on the page (a copy, which may land in another folder),
 * `error` on the page as an alert that stays until it is closed or the next action succeeds.
 */
export type NoticeLook = "said" | "shown" | "error";
/** `stays`: bei einem Fehler die Zeile, die nun doch bleibt (zu `leaving`). */
export type Notice = { text: string; look: NoticeLook; stays?: string };

/**
 * Nach einem Fehler bleibt die Zeile, außer den Eintrag gibt es hier nicht mehr (404, etwa in einem anderen
 * Tab gelöscht): Dann geht sie mit der neuen Liste, und der Fokus soll zur nächsten.
 */
export const staysAfter = (error: unknown, id: string): Pick<Notice, "stays"> =>
  isApiFailure(error) && error.status === 404 ? {} : { stays: id };

/**
 * What a row tells its table (node-table.tsx): a message for the line above the table, seen and
 * heard even when the row is gone or its buttons are faded out, and that a node is about to leave
 * the list, so the focus then goes on to the next row instead of the top of the page (an error
 * after it keeps the row, and the focus where it is).
 */
export type TableContext = {
  announce: (notice: Notice) => void;
  leaving: (id: string) => void;
  /** An action of a row went through: an earlier failure no longer applies. */
  succeeded: () => void;
};

export const TableNotice = createContext<TableContext>({
  announce: () => {},
  leaving: () => {},
  succeeded: () => {},
});

export const useTableNotice = () => useContext(TableNotice);
