import { createContext, useContext } from "react";

/**
 * How a message about the list is given: `said` only to a screen reader (the new order, which the
 * arrows already show), `shown` also on the page (a copy, which may land in another folder),
 * `error` on the page as an alert.
 */
export type NoticeLook = "said" | "shown" | "error";
export type Notice = { text: string; look: NoticeLook };

/**
 * Tells the list's one message line (node-table.tsx) what to say. It stays above the table, so a
 * message is seen and heard even when the row it came from is gone or its buttons are faded out.
 */
export const TableNotice = createContext<(notice: Notice) => void>(() => {});

export const useTableNotice = () => useContext(TableNotice);
