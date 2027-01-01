/**
 * Alle Sitzungen teilen sich einen Prozess. Was eine Nachricht kostet, hängt nicht nur an ihr: Ein `auth`
 * von wenigen Bytes schickt das ganze Protokoll, und wer Sperren zurückgibt, geht alle durch. Deshalb zählt
 * hier die Zeit, die die Nachrichten eines Kontos gerechnet haben. Wer viel verbraucht hat, wartet, bis er
 * wieder dran ist, und so lange kommen die anderen zum Zug. Verworfen oder abgelehnt wird dafür nichts.
 */

/** Der Teil der Zeit, den ein Konto auf Dauer bekommt. */
const SHARE = 1 / 4;

/**
 * So viel darf es vorher am Stück rechnen, in ms. Tippen kostet je Nachricht unter 1 ms; auch eine Sperre für
 * jeden Absatz eines sehr langen Textes oder ein großes Einfügen passt hinein.
 */
const BURST_MS = 1_000;

/**
 * So viel darf von einem Konto warten, in Zeichen; danach schließt das Relay die Verbindung, damit der
 * Speicher reicht. Eine Engine sendet den nächsten Teil eines Speicherns (rund 1,5 MiB) erst nach der Antwort
 * auf den vorigen (sdkjs common/docscoapi.js `_onSavePartChanges`).
 */
export const MAX_WAITING = 64 * 1024 * 1024;

/** Was eine wartende Nachricht neben ihrem Text belegt, großzügig geschätzt. */
const OVERHEAD = 1024;

export type TurnDeps = { now?: () => number; sleep?: (ms: number) => Promise<void> };

type Turn = { account: string; size: number; work: () => void };

export const createTurns = ({
  now = () => performance.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: TurnDeps = {}) => {
  /** Je Konto, wann seine verbrauchte Zeit bei seinem Anteil abgegolten ist. */
  const settledAt = new Map<string, number>();
  const waiting = new Map<string, number>();
  /**
   * Je Konto die letzte Nachricht: Die Reihenfolge bleibt, auch über Verbindungen hinweg. Meldete sich eine
   * Engine nach einem Abriss wieder an, bevor zählt, was sie davor sandte, fiele das weg, etwa ein Rückgängig.
   */
  const last = new Map<string, Promise<void>>();

  const untilTurn = async (account: string): Promise<void> => {
    const ms = (settledAt.get(account) ?? 0) - now() - BURST_MS / SHARE;
    if (ms <= 0) return;
    await sleep(ms);
    // Ein Timer kann etwas zu früh ablaufen.
    return untilTurn(account);
  };

  const run = async ({ account, size, work }: Turn): Promise<void> => {
    await untilTurn(account);
    const start = now();
    try {
      work();
    } catch (error) {
      // Die nächsten Nachrichten zählen trotzdem.
      console.error("A collaboration message failed:", error);
    }
    settledAt.set(account, Math.max(settledAt.get(account) ?? 0, start) + (now() - start) / SHARE);
    const left = (waiting.get(account) ?? 0) - size - OVERHEAD;
    if (left > 0) waiting.set(account, left);
    else waiting.delete(account);
  };

  /**
   * Reiht `work` ein; false, wenn von diesem Konto schon zu viel wartet: Dann läuft es nie. Ohne `size`, das
   * Ende einer Verbindung, läuft es immer: Sonst blieben ihre Sperren.
   */
  return (turn: Turn): boolean => {
    const { account, size } = turn;
    const before = waiting.get(account) ?? 0;
    if (size > 0 && before > MAX_WAITING) return false;
    waiting.set(account, before + size + OVERHEAD);
    const done = (last.get(account) ?? Promise.resolve()).then(() => run(turn));
    last.set(account, done);
    done.then(() => {
      if (last.get(account) === done) last.delete(account);
    });
    return true;
  };
};
