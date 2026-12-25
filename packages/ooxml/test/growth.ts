/** Rechenzeit je Aufruf in Millisekunden. Ein kurzer Aufruf läuft oft genug, dass sie sich messen lässt. */
const cpuTime = (run: () => void): number => {
  // let: wächst, bis die Messung lang genug ist.
  let runs = 0;
  const start = process.cpuUsage().user;
  const spent = () => (process.cpuUsage().user - start) / 1000;
  do {
    run();
    runs += 1;
  } while (spent() < 30);
  return spent() / runs;
};

const fastest = (run: () => void): number => Math.min(...Array.from({ length: 3 }, () => cpuTime(run)));

/**
 * Wievielmal so lang `run` für die achtfache Eingabe braucht: linear achtmal, quadratisch 64-mal. Gemessen wird
 * Rechenzeit, sonst zählte mit, was nebenher läuft.
 */
export const growth = <T>(run: (input: T) => void, make: (n: number) => T, n: number): number => {
  const [small, large] = [make(n), make(8 * n)];
  return fastest(() => run(large)) / fastest(() => run(small));
};
