import { useEffect, useState } from "react";

/** Schneller ist das meiste fertig; der Hinweis blitzte dann nur auf. */
const DELAY_MS = 700;

/** Ob etwas schon so lange läuft, dass ein Hinweis darauf hilft. */
export const useLate = (isRunning: boolean): boolean => {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    if (!isRunning) return;
    const timer = setTimeout(() => setIsLate(true), DELAY_MS);
    return () => {
      clearTimeout(timer);
      setIsLate(false);
    };
  }, [isRunning]);
  return isRunning && isLate;
};
