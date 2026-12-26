import { type RouterHistory, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LeaveSource } from "./leave-source";
import type { SaveOutcome } from "./use-text-save";

/** So lange wartet das Verlassen still auf das Speichern; danach fragt es, und das Speichern läuft weiter. */
const LEAVE_TIMEOUT_MS = 10_000;

/** Länger braucht der Browser nicht, um ein aufgehaltenes „Zurück“ zurückzunehmen. */
const ROLLBACK_LIMIT_MS = 500;

type Navigation = Parameters<Parameters<RouterHistory["block"]>[0]["blockerFn"]>[0];
type Place = Navigation["nextLocation"];

/** Warum gefragt wird: Das Speichern ist gescheitert oder geht nicht, oder es dauert. */
export type LeaveQuestion = "failed" | "slow";

export type Leaving = {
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

/**
 * Führt später dorthin, wohin jemand wollte. Vor und zurück im Browser hat dieser schon ausgeführt, wenn der
 * Router fragt; er nimmt es zurück (@tanstack/history `onPushPopEvent`), und erst danach geht es wieder dorthin.
 */
const wayTo = (
  history: RouterHistory,
  { action, currentLocation, nextLocation }: Navigation,
): (() => Promise<void>) => {
  const { href, state } = nextLocation;
  const onward = { ignoreBlocker: true };
  if (action === "PUSH") return async () => history.push(href, state, onward);
  if (action === "REPLACE") return async () => history.replace(href, state, onward);
  const steps = indexOf(nextLocation) - indexOf(currentLocation);
  const rolledBack = new Promise<void>((resolve) => {
    window.addEventListener("popstate", () => resolve(), { once: true });
    setTimeout(resolve, ROLLBACK_LIMIT_MS);
  });
  return async () => {
    await rolledBack;
    history.go(steps, onward);
  };
};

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

/**
 * Der eine Weg aus jedem Editor (docs/collaboration.md „Saving“): Knöpfe, Links, vor und zurück im Browser und
 * Kontext gehen alle über den Verlauf des Routers. Ist nichts offen, geht es sofort weiter. Sonst hält es die
 * Person auf, wartet auf ein laufendes Speichern, speichert den Rest und geht dann dorthin, wohin sie zuletzt
 * wollte. Scheitert es, geht es nicht oder dauert es zu lange, fragt ein Dialog (leave-dialog.tsx). Zur Anmeldung
 * ist der Weg immer frei: Ohne Sitzung ließe sich nichts speichern (use-unsaved-text.ts).
 *
 * Aufgehalten wird sofort, nicht erst nach dem Warten: Bis dahin stünde nach „Zurück“ im Browser schon die
 * andere Adresse da, und jedes weitere verschöbe sie. Deshalb auch `history.block` statt `useBlocker`: Nur dort
 * steht, wie viele Schritte es waren. Vor dem Schließen des Tabs warnt save-status.tsx.
 */
export const useLeaveAfterSave = (source: LeaveSource | null, saving: boolean): Leaving => {
  const { history } = useRouter();
  const latest = useRef(source);
  latest.current = source;
  const { isSaving, saved } = useRunningSave(saving);
  /** Der laufende Versuch zu gehen; ein anderer oder keiner, sobald die Person bleibt oder fort ist. */
  const attempt = useRef<{ go: () => Promise<void> } | null>(null);
  /** Ein Speichern, auf das schon einmal zu lange gewartet wurde, läuft noch: Beim nächsten Mal wird gleich gefragt. */
  const isOverdue = useRef(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [question, setQuestion] = useState<LeaveQuestion | null>(null);

  const end = useCallback(() => {
    attempt.current = null;
    setIsLeaving(false);
    setQuestion(null);
  }, []);
  const stay = useCallback(() => {
    if (!attempt.current) return;
    end();
    latest.current?.onStay?.();
  }, [end]);
  const leave = useCallback(() => {
    const go = attempt.current?.go;
    end();
    void go?.();
  }, [end]);

  const start = useCallback(
    async (go: () => Promise<void>) => {
      const own = { go };
      attempt.current = own;
      const isCurrent = () => attempt.current === own;
      setIsLeaving(true);
      latest.current?.onLeave?.();
      const ask = () => {
        if (!isCurrent()) return;
        isOverdue.current = true;
        setQuestion("slow");
      };
      const timer = setTimeout(ask, isOverdue.current ? 0 : LEAVE_TIMEOUT_MS);
      await saved();
      const outcome = await saveAll(() => latest.current, isCurrent);
      clearTimeout(timer);
      isOverdue.current = false;
      if (!isCurrent()) return;
      if (outcome === "stored") leave();
      else if (outcome === "asked") stay();
      else setQuestion("failed");
    },
    [saved, leave, stay],
  );

  useEffect(() => {
    const isFree = ({ currentLocation, nextLocation }: Navigation) =>
      nextLocation.pathname === "/login" ||
      isSamePage(currentLocation, nextLocation) ||
      !(attempt.current || isSaving.current || latest.current?.isUnsaved());
    const blockerFn = async (navigation: Navigation) => {
      if (isFree(navigation)) return false;
      // Die Sitzung ist vorbei und die Anmeldung schon auf dem Weg: Sie gilt, nicht ein Klick von davor.
      if (navigation.currentLocation.pathname === "/login") return true;
      const go = wayTo(history, navigation);
      if (attempt.current) attempt.current.go = go;
      else void start(go);
      return true;
    };
    return history.block({ blockerFn, enableBeforeUnload: false });
  }, [history, start, isSaving]);
  // Ist der Editor zu, führt nichts mehr aus der nächsten Seite weg.
  useEffect(
    () => () => {
      attempt.current = null;
    },
    [],
  );

  return { isLeaving, question, stay, leave };
};
