import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

const LONG_PRESS_MS = 500;
/** So weit darf der Finger wandern; weiter heißt scrollen. */
const SLOP = 10;

/**
 * Langes Tippen mit dem Finger (`onPress` leer: gibt es hier nicht). Der Klick, der danach kommt, öffnet nichts.
 * `isElsewhere`: Der Finger liegt auf etwas in der Zeile, das selbst etwas tut. `isTouch` sagt, ob zuletzt ein Finger kam: Android meldet langes Tippen auch als Rechtsklick.
 */
export const useLongPress = (
  onPress: (() => void) | undefined,
  isElsewhere: (event: PointerEvent) => boolean,
) => {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pressed = useRef(false);
  const touched = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const stop = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    isTouch: () => touched.current,
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        const { pointerType, clientX: x, clientY: y } = event;
        stop();
        pressed.current = false;
        touched.current = pointerType === "touch";
        if (!touched.current || !onPress || isElsewhere(event)) return;
        from.current = { x, y };
        timer.current = setTimeout(() => {
          pressed.current = true;
          onPress();
        }, LONG_PRESS_MS);
      },
      onPointerMove: ({ clientX, clientY }: PointerEvent) => {
        if (Math.hypot(clientX - from.current.x, clientY - from.current.y) > SLOP) stop();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onClickCapture: (event: MouseEvent) => {
        if (!pressed.current) return;
        pressed.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
};
