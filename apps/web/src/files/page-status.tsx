import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNotLoaded } from "../ui/not-loaded";
import { useNotice } from "../ui/use-notice";

type Status = { text: string; id: number };

const PageStatusContext = createContext<(text: string) => void>(() => {});

/**
 * Die eine Zeile, in der die Dateiseiten sagen, was gerade ist: Laden, leer, Hochladen. Sie gehört dem
 * Rahmen und bleibt beim Wechsel der Seite stehen, denn eine Region, die erst mit ihrem Text kommt,
 * sagen Screenreader oft nicht an (WCAG 4.1.3). Zu sehen ist der Text auf der Seite selbst; hier geht er
 * nach einigen Sekunden wieder, sonst käme er beim Durchlesen der Seite zweimal.
 */
export const PageStatus = ({ children }: { children: ReactNode }) => {
  const [status, setStatus] = useNotice<Status>();
  const said = useRef(0);
  const say = useCallback(
    (text: string) => {
      said.current += 1;
      setStatus(text ? { text, id: said.current } : null);
    },
    [setStatus],
  );
  return (
    <PageStatusContext value={say}>
      <p role="status" data-testid="page-status" className="sr-only">
        {/* Neu mit jedem Text: Zwei leere Ordner nacheinander sind zwei Ansagen. */}
        {status && <span key={status.id}>{status.text}</span>}
      </p>
      {children}
    </PageStatusContext>
  );
};

/** Sagt `text` an und nimmt ihn zurück, wenn die Seite ihn nicht mehr zeigt; nach einigen Sekunden geht er von selbst. */
export const usePageStatus = (text: string) => {
  const say = useContext(PageStatusContext);
  useEffect(() => {
    if (!text) return;
    say(text);
    return () => say("");
  }, [text, say]);
};

type Listing = {
  isPending: boolean;
  isFetching: boolean;
  /** `paused`: Ohne Netz wartet die Anfrage; die Liste ist dann die von vorher, oder die Seite sagt, warum keine da ist. */
  fetchStatus: "fetching" | "paused" | "idle";
  error: Error | null;
  data: { length: number } | undefined;
};

/**
 * Was eine Liste sagt, solange `busy` nichts Dringenderes nennt: dass sie lädt, und dass nichts darin ist,
 * wenn sie so aufgeht. Das entscheidet die erste Antwort des Servers, nicht was die App von vorher weiß.
 * Geht der letzte Eintrag erst hier weg, führt die Tabelle den Fokus auf denselben Text
 * (table-messages.tsx); zweimal braucht ihn niemand. Nach dem Hochladen wäre „leer“ falsch: Die Liste
 * ist nur noch nicht neu geladen.
 */
export const useListStatus = (
  { isPending, isFetching, fetchStatus, error, data }: Listing,
  { loading, empty, busy = "" }: { loading: string; empty: string; busy?: string },
) => {
  const [opened, setOpened] = useState<"empty" | "filled" | null>(null);
  const answered = data !== undefined && !isFetching && fetchStatus !== "paused" && !error;
  const isFilled = busy !== "" || (data !== undefined && data.length > 0 && (answered || opened === "empty"));
  if (opened !== "filled" && isFilled) setOpened("filled");
  else if (opened === null && answered) setOpened("empty");
  // Steht da, warum nichts kommt, widerspräche „Lädt …“ dem.
  const reason = useNotLoaded({ data, error, fetchStatus });
  const idle = isPending && !reason ? loading : opened === "empty" && data?.length === 0 ? empty : "";
  usePageStatus(busy || idle);
};
