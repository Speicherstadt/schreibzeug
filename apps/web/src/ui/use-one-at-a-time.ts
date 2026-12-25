import { useRef } from "react";

/**
 * Lässt eine Anfrage erst wieder hinaus, wenn die letzte beantwortet ist. `disabled` allein genügt nicht: Der Knopf
 * sperrt erst mit dem nächsten Zeichnen, und der zweite Klick eines Doppelklicks kommt manchmal davor.
 */
export const useOneAtATime = () => {
  const running = useRef(false);
  return (send: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    const done = () => {
      running.current = false;
    };
    send().then(done, done);
  };
};
