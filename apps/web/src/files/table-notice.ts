import { createContext, type RefObject, useContext } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { wasLost } from "../api/lost";
import type { SortList } from "./sort";

/**
 * How a message about the list is given: `said` only to a screen reader (the new order, which the
 * arrows already show), `shown` also on the page (a copy, which may land in another folder),
 * `error` on the page as an alert that stays until it is closed or the next action succeeds.
 */
export type NoticeLook = "said" | "shown" | "error";
/**
 * `stays`: bei einem Fehler die Zeile, die nun doch bleibt (zu `leaving`); dorthin führt „Schließen“ zurück.
 * `about`: ebenso, wenn offen ist, ob die Zeile bleibt.
 * `back`: wohin es stattdessen führt, wenn der Fehler die ganze Liste betrifft und keine Zeile.
 */
export type Notice = {
  text: string;
  look: NoticeLook;
  stays?: string;
  about?: string;
  back?: RefObject<HTMLElement | null>;
};

/** Ob es den Eintrag nicht mehr gibt, etwa in einem anderen Tab gelöscht; fehlt nur das Ziel, bleibt er. */
export const isGone = (error: unknown): boolean => isApiFailure(error) && error.error.code === "not_found";

const LONG_NAME = 30;

/** Ein langer Name, in der Mitte gekürzt: Am Handy stünde der Grund sonst unter dem sichtbaren Teil der Meldung. */
export const shortName = (name: string): string => {
  const characters = [...new Intl.Segmenter().segment(name)].map(({ segment }) => segment);
  if (characters.length <= LONG_NAME) return name;
  return `${characters.slice(0, 18).join("").trimEnd()}…${characters.slice(-11).join("").trimStart()}`;
};

/**
 * Der Fehler einer Zeile. Sie bleibt, außer den Eintrag gibt es hier nicht mehr (`not_found`, etwa in einem anderen
 * Tab gelöscht): Dann geht sie mit der neuen Liste, und der Fokus soll zur nächsten. `unsure` steht da, wenn nur die
 * Antwort verloren ging; ob die Zeile bleibt, zeigt dann die neue Liste.
 */
export const rowFailure = (
  error: unknown,
  { id, name: fullName }: { id: string; name: string },
  say: (texts: { name: string; reason: string }) => string,
  unsure?: (texts: { name: string }) => string,
): Notice => {
  const name = shortName(fullName);
  if (unsure && wasLost(error)) return { look: "error", text: unsure({ name }), about: id };
  return {
    look: "error",
    text: say({ name, reason: messageOf(error) }),
    ...(isApiFailure(error) && error.error.kind === "not_found" && error.error.code !== "target_not_found"
      ? {}
      : { stays: id }),
  };
};

/**
 * What a row tells its table (node-table.tsx): a message for the line above the table, seen and
 * heard even when the row is gone or its buttons are faded out, and that a node is about to leave
 * the list, so the focus then goes on to the next row instead of the top of the page (an error
 * after it keeps the row, and the focus where it is, unless only the answer was lost).
 */
export type TableContext = {
  list: SortList;
  announce: (notice: Notice) => void;
  leaving: (id: string) => void;
  /** An action of a row, emptying the trash or creating something went through: an earlier failure no longer applies. */
  succeeded: () => void;
  /** Der Server hat geantwortet und abgelehnt: Die Zeile bleibt, und ein „vielleicht schon“ zu ihr gilt nicht mehr. */
  refused: (id: string) => void;
};

/**
 * Meldet über der Liste, woran etwas scheiterte, wenn die Liste danach neu lädt: Gibt es den Eintrag nicht mehr,
 * geht der Fokus zur nächsten Zeile.
 */
export const reportFailure =
  (
    table: TableContext,
    node: { id: string; name: string },
    say: (texts: { name: string; reason: string }) => string,
    unsure?: (texts: { name: string }) => string,
  ) =>
  (error: unknown) => {
    if (isGone(error)) table.leaving(node.id);
    table.announce(rowFailure(error, node, say, unsure));
  };

export const TableNotice = createContext<TableContext>({
  list: "folder",
  announce: () => {},
  leaving: () => {},
  succeeded: () => {},
  refused: () => {},
});

export const useTableNotice = () => useContext(TableNotice);
