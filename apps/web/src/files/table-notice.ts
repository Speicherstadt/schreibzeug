import { createContext, useContext } from "react";

/**
 * Says something about the list to a screen reader (node-table.tsx keeps the one live region of
 * the list, so a message is heard even when the row it came from is gone).
 */
export const TableNotice = createContext<(message: string) => void>(() => {});

export const useTableNotice = () => useContext(TableNotice);
