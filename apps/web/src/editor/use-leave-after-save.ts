import { type RouterHistory, useRouter } from "@tanstack/react-router";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { LeaveSource } from "./leave-source";
import type { SaveOutcome } from "./use-text-save";

/** So lange wartet das Verlassen still auf das Speichern; danach fragt es, und das Speichern läuft weiter. */
const LEAVE_TIMEOUT_MS = 10_000;

/** Länger braucht der Browser nicht, um ein aufgehaltenes „Zurück“ zurückzunehmen. */
const ROLLBACK_LIMIT_MS = 500;

/** So lange nach dem letzten Schritt im Verlauf kommt keiner mehr, der schon unterwegs war. */
const QUIET_MS = 50;

/** So oft wird die Adresse höchstens berichtigt. */
const MAX_CORRECTIONS = 5;

type Navigation = Parameters<Parameters<RouterHistory["block"]>[0]["blockerFn"]>[0];
type Place = Navigation["nextLocation"];

/** Warum gefragt wird: Das Speichern ist gescheitert oder geht nicht, oder es dauert. */
export type LeaveQuestion = "failed" | "slow";

/** Ein Versuch zu gehen: `go` geht, ohne weiter auf das Speichern zu warten. */
type Attempt = {
  go: () => void;
  /** Statt `go`, wenn alles gespeichert ist. */
  onSaved?: () => void;
  onStay?: (() => void) | undefined;
};

export type Leaving = {
  /**
   * Für das Fenster der Desktop-App (use-save-before-close.ts): beginnt einen Versuch, falls etwas offen ist und
   * keiner läuft. Ergibt, woran er ist; „free“, wenn nichts mehr offen ist.
   */
  request: (closing: Attempt) => "free" | "saving" | LeaveQuestion;
  /** Jemand will gehen und wartet. */
  isLeaving: boolean;
  question: LeaveQuestion | null;
  stay: () => void;
  /** Geht, ohne weiter auf das Speichern zu warten. */
  leave: () => void;
};

const isSamePage = (one: Place, other: Place) =>
  one.pathname === other.pathname && one.search === other.search;

const indexOf = ({ state }: Place) => state.__TSR_index;

/** Wartet auf den nächsten Schritt im Verlauf des Browsers und dann, bis keiner mehr kommt. */
const quietHistory = () =>
  new Promise<void>((resolve) => {
    const finish = () => {
      window.removeEventListener("popstate", onStep);
      resolve();
    };
    const timer = { id: setTimeout(finish, ROLLBACK_LIMIT_MS) };
    const onStep = () => {
      clearTimeout(timer.id);
      timer.id = setTimeout(finish, QUIET_MS);
    };
    window.addEventListener("popstate", onStep);
  });

/**
 * Vor und zurück im Browser hat dieser schon ausgeführt, wenn der Router fragt; er nimmt es zurück
 * (@tanstack/history `onPushPopEvent`). Kommen mehrere Schritte schneller, als er das kann, hält er den nächsten
 * für seinen eigenen, und die Adresse bliebe bei einer anderen Seite stehen: Dann geht es von hier aus zurück.
 *
 * Hat er dabei einen Schritt verlangt, den der Browser nicht mehr machen musste, wartet er weiter darauf
 * (`ignoreNextPop`) und verschluckte das nächste „Zurück“: Die Adresse wäre dann der Ordner, zu sehen bliebe das
 * Dokument. Ein Schritt auf der Stelle beendet das Warten; wartet er nicht, liest er nur dieselbe Adresse neu.
 */
const addressReturned = async (
  history: RouterHistory,
  steps = 0,
  corrections = MAX_CORRECTIONS,
): Promise<void> => {
  const quiet = quietHistory();
  if (steps) window.history.go(steps);
  await quiet;
  const missing = indexOf(history.location) - window.history.state?.__TSR_index;
  if (missing && corrections > 0) return addressReturned(history, missing, corrections - 1);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
};

/** Führt dorthin, wohin jemand wollte. */
const wayTo = (
  history: RouterHistory,
  { action, currentLocation, nextLocation }: Navigation,
): (() => void) => {
  const { href, state } = nextLocation;
  const onward = { ignoreBlocker: true };
  if (action === "PUSH") return () => history.push(href, state, onward);
  if (action === "REPLACE") return () => history.replace(href, state, onward);
  return () => history.go(indexOf(nextLocation) - indexOf(currentLocation), onward);
};

const isStep = ({ action }: Navigation) => action !== "PUSH" && action !== "REPLACE";

/** Ob gerade ein Speichern läuft, und eine Funktion, die auf sein Ende wartet. */
const useRunningSave = (saving: boolean) => {
  const isSaving = useRef(saving);
  isSaving.current = saving;
  const waiting = useRef(new Set<() => void>());
  useEffect(() => {
    if (saving) return;
    for (const resolve of waiting.current) resolve();
    waiting.current.clear();
  }, [saving]);
  const saved = useCallback(
    () =>
      isSaving.current
        ? new Promise<void>((resolve) => void waiting.current.add(resolve))
        : Promise.resolve(),
    [],
  );
  return { isSaving, saved };
};

/** Die Frage im Dialog, und `asked` dasselbe für den, der zwischen zwei Bildern danach fragt. */
const useQuestion = () => {
  const [question, setShown] = useState<LeaveQuestion | null>(null);
  const asked = useRef(question);
  const setQuestion = useCallback((next: LeaveQuestion | null) => {
    asked.current = next;
    setShown(next);
  }, []);
  return { question, asked, setQuestion };
};

/**
 * Speichert, bis nichts Eigenes mehr offen ist. Wer beim Warten weitertippt, behält auch das; bleibt danach
 * immer noch etwas offen, etwa eine angefangene Formel, die keine Kopie aufnimmt, wird gefragt.
 */
const saveAll = async (
  source: () => LeaveSource | null,
  isCurrent: () => boolean,
  rounds = 2,
): Promise<SaveOutcome> => {
  // Jedes Mal: Auch während des Speicherns kann ein Einfügen begonnen haben.
  const hasArrived = (await source()?.arrived?.()) ?? false;
  const current = source();
  if (!current || !isCurrent() || !(hasArrived || current.isUnsaved())) return "stored";
  if (rounds === 0 || !current.canSave()) return "failed";
  const outcome = await current.save();
  if (outcome !== "stored" || !source()?.isTypedOn()) return outcome;
  if (rounds === 1 && source()?.isUnsure?.()) return "stored";
  return saveAll(source, isCurrent, rounds - 1);
};

/** Hält jeden Weg aus dem Editor auf, solange etwas offen ist (`isOpen`), und beginnt einen Versuch zu gehen. */
const useHeldHistory = ({
  history,
  attempt,
  returning,
  isOpen,
  start,
}: {
  history: RouterHistory;
  attempt: RefObject<Attempt | null>;
  returning: RefObject<Promise<void> | null>;
  isOpen: () => boolean;
  start: (own: Attempt) => Promise<void>;
}) => {
  useEffect(() => {
    const isFree = ({ currentLocation, nextLocation }: Navigation) =>
      nextLocation.pathname === "/login" ||
      isSamePage(currentLocation, nextLocation) ||
      !(attempt.current || isOpen());
    const blockerFn = async (navigation: Navigation) => {
      if (isFree(navigation)) return false;
      // Die Sitzung ist vorbei und die Anmeldung schon auf dem Weg: Sie gilt, nicht ein Klick von davor.
      if (navigation.currentLocation.pathname === "/login") return true;
      if (isStep(navigation))
        returning.current ??= addressReturned(history).finally(() => {
          returning.current = null;
        });
      const go = wayTo(history, navigation);
      if (attempt.current) attempt.current.go = go;
      else void start({ go });
      return true;
    };
    return history.block({ blockerFn, enableBeforeUnload: false });
  }, [history, attempt, returning, isOpen, start]);
};

/**
 * Der eine Weg aus jedem Editor (docs/internals/collaboration-saving.md „Saving“): Knöpfe, Links, vor und zurück im Browser und
 * Kontext gehen alle über den Verlauf des Routers. Ist nichts offen, geht es sofort weiter. Sonst hält es die
 * Person auf, wartet auf ein laufendes Speichern, speichert den Rest und geht dann dorthin, wohin sie zuletzt
 * wollte. Scheitert es, geht es nicht oder dauert es zu lange, fragt ein Dialog (leave-dialog.tsx). Zur Anmeldung
 * ist der Weg immer frei: Ohne Sitzung ließe sich nichts speichern (use-unsaved-text.ts).
 *
 * Aufgehalten wird sofort, nicht erst nach dem Warten: Bis dahin stünde nach „Zurück“ im Browser schon die
 * andere Adresse da, und jedes weitere verschöbe sie. Deshalb auch `history.block` statt `useBlocker`: Nur dort
 * steht, wie viele Schritte es waren. Vor dem Schließen des Tabs warnt save-status.tsx, in der
 * Desktop-App speichert use-save-before-close.ts.
 */
export const useLeaveAfterSave = (source: LeaveSource | null, saving: boolean): Leaving => {
  const { history } = useRouter();
  const latest = useRef(source);
  latest.current = source;
  const { isSaving, saved } = useRunningSave(saving);
  /** Der laufende Versuch zu gehen; ein anderer oder keiner, sobald die Person bleibt oder fort ist. */
  const attempt = useRef<Attempt | null>(null);
  /** Der Browser nimmt gerade ein „Zurück“ oder „Vorwärts“ zurück; vorher führt nichts richtig weiter. */
  const returning = useRef<Promise<void> | null>(null);
  /** Ein Speichern, auf das schon einmal zu lange gewartet wurde, läuft noch: Beim nächsten Mal wird gleich gefragt. */
  const isOverdue = useRef(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const { question, asked, setQuestion } = useQuestion();

  const end = useCallback(() => {
    attempt.current = null;
    setIsLeaving(false);
    setQuestion(null);
  }, [setQuestion]);
  const stay = useCallback(() => {
    const stayed = attempt.current;
    if (!stayed) return;
    end();
    latest.current?.onStay?.();
    stayed.onStay?.();
  }, [end]);
  const goOn = useCallback(async () => {
    const go = attempt.current?.go;
    end();
    await returning.current;
    go?.();
  }, [end]);
  const leave = useCallback(() => {
    latest.current?.onDiscard?.();
    void goOn();
  }, [goOn]);

  const start = useCallback(
    async (own: Attempt) => {
      attempt.current = own;
      const isCurrent = () => attempt.current === own;
      setIsLeaving(true);
      latest.current?.onLeave?.();
      const ask = async () => {
        await returning.current;
        if (!isCurrent()) return;
        isOverdue.current = true;
        setQuestion("slow");
      };
      const timer = setTimeout(ask, isOverdue.current ? 0 : LEAVE_TIMEOUT_MS);
      await saved();
      const outcome = await saveAll(() => latest.current, isCurrent).catch(() => "failed" as const);
      clearTimeout(timer);
      // Erst wenn die Adresse wieder stimmt: Ein „Zurück“ gleich nach der Antwort ginge sonst im Berichtigen unter.
      await returning.current;
      isOverdue.current = false;
      if (!isCurrent()) return;
      if (outcome === "stored" && own.onSaved) {
        end();
        latest.current?.onStay?.();
        own.onSaved();
      } else if (outcome === "stored") void goOn();
      else if (outcome === "asked") stay();
      else setQuestion("failed");
    },
    [saved, end, goOn, stay, setQuestion],
  );
  const isOpen = useCallback(() => isSaving.current || Boolean(latest.current?.isUnsaved()), [isSaving]);
  const request = useCallback(
    (closing: Attempt) => {
      // Die Person geht schon selbst: Dann gilt ihr Weg, und die App erfährt nur, wenn sie bleibt.
      if (attempt.current) attempt.current.onStay = closing.onStay;
      else if (isOpen()) void start({ ...closing });
      else return "free";
      return asked.current ?? "saving";
    },
    [start, isOpen, asked],
  );

  useHeldHistory({ history, attempt, returning, isOpen, start });
  // Ist der Editor zu, führt nichts mehr aus der nächsten Seite weg.
  useEffect(
    () => () => {
      attempt.current = null;
    },
    [],
  );

  return { request, isLeaving, question, stay, leave };
};
