/** Je Datei höchstens eine laufende Wartezeit von `ms`. */
export const createWaits = (setTimer: (run: () => void, ms: number) => () => void, ms: number) => {
  const running = new Map<string, () => void>();
  const stop = (fileId: string) => {
    running.get(fileId)?.();
    running.delete(fileId);
  };
  const start = (fileId: string, expire: () => void) => {
    stop(fileId);
    const run = () => {
      running.delete(fileId);
      expire();
    };
    running.set(fileId, setTimer(run, ms));
  };
  return { start, stop };
};
