import { useEffect, useRef } from "react";

/** Ob das, was fragt, noch dasteht, wenn die Antwort kommt: Ein geschlossener Dialog darf keinen anderen schließen. */
export const useShown = () => {
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return shown;
};
