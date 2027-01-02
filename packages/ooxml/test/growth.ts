/**
 * Rechenzeit dieses Threads in Millisekunden. Die des ganzen Prozesses zählte mit, was Bun nebenher in eigenen Threads
 * übersetzt und aufräumt. Das ist mal ein Zehntel, mal mehr als der Lauf selbst und schwankt mit der Last.
 */
const spentByThread = (): number => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

/** Rechenzeit je Aufruf. Ein kurzer Aufruf läuft oft genug, dass sie sich messen lässt. */
const cpuTime = (run: () => void): number => {
  // let: wächst, bis die Messung lang genug ist.
  let runs = 0;
  const start = spentByThread();
  do {
    run();
    runs += 1;
  } while (spentByThread() - start < 30);
  return (spentByThread() - start) / runs;
};

/**
 * Wievielmal so lang `run` für die achtfache Eingabe braucht: linear achtmal, quadratisch 64-mal. Beide Größen sind
 * abwechselnd dran, sonst träfe eine langsame Phase oder der noch nicht übersetzte Code nur eine von beiden.
 */
export const growth = <T>(run: (input: T) => void, make: (n: number) => T, n: number): number => {
  const [small, large] = [make(n), make(8 * n)];
  const passes = Array.from({ length: 3 }, () => ({
    large: cpuTime(() => run(large)),
    small: cpuTime(() => run(small)),
  }));
  return Math.min(...passes.map((pass) => pass.large)) / Math.min(...passes.map((pass) => pass.small));
};
