/** Klicks und Tipps ins Dokument, während getippter Text wartet (held-input.ts). */

type PressWindow = Pick<Window, "addEventListener">;

/** So weit darf ein Finger rutschen und tippt trotzdem; darüber hinaus wischt er. */
const TAP_RADIUS = 10;

const isTapOrClick = (down: PointerEvent, up: PointerEvent) =>
  down.button === 0 &&
  (down.pointerType !== "touch" ||
    Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) <= TAP_RADIUS);

/**
 * Ein Klick versetzte den Cursor, bevor da ist, was davor getippt wurde. Er kommt deshalb danach an die
 * Reihe; ginge er verloren, landete am alten Cursor, was die Person nach ihm schreibt.
 *
 * Festgehalten wird das Drücken, nachgereicht beides beim Loslassen: Die Maus wertet die Engine beim
 * Drücken aus (word/Drawing/HtmlPage.js onMouseDown), den Finger erst beim Loslassen, auch wenn sie vom
 * Drücken nichts weiß (word/Drawing/mobileTouchManager.js onTouchEnd). Neben den Zeigern hört sie auf
 * Android auf Berührungen (vendor/iscroll.js _initEvents).
 */
export const holdPresses = (
  win: PressWindow,
  hasWaiting: () => boolean,
  later: (run: () => void) => void,
  /** Felder, die der Browser selbst bedient: Ein nachgereichter Klick setzte dort weder Fokus noch Cursor. */
  isOwnField: (target: EventTarget | null) => boolean,
  /** Merkt sich die Ansicht, in der geklickt wird, und stellt sie für den nachgereichten Klick wieder her. */
  rememberView: () => () => void,
): void => {
  const state: { down: PointerEvent | null; isHeld: boolean; replaying: boolean } = {
    down: null,
    isHeld: false,
    replaying: false,
  };
  const stop = (event: Event) => {
    event.stopImmediatePropagation();
    event.preventDefault();
  };
  const listen = <N extends keyof WindowEventMap>(name: N, take: (event: WindowEventMap[N]) => unknown) =>
    win.addEventListener(name, (event) => !state.replaying && take(event), true);
  const replay = (down: PointerEvent, up: PointerEvent) => {
    state.replaying = true;
    try {
      down.target?.dispatchEvent(new PointerEvent("pointerdown", down));
      down.target?.dispatchEvent(new PointerEvent("pointerup", up));
    } finally {
      state.replaying = false;
    }
  };

  listen("pointerdown", (event) => {
    state.isHeld = hasWaiting() && !isOwnField(event.target);
    state.down = state.isHeld ? event : null;
    if (state.isHeld) stop(event);
  });
  listen("mousedown", (event) => {
    if (state.isHeld || (hasWaiting() && !isOwnField(event.target))) stop(event);
  });
  for (const name of ["touchstart", "touchend"] as const)
    listen(name, (event) => state.isHeld && event.stopImmediatePropagation());
  listen("pointerup", (event) => {
    const { down } = state;
    state.down = null;
    if (!down) return;
    stop(event);
    if (!isTapOrClick(down, event)) return;
    if (!hasWaiting()) return replay(down, event);
    const showView = rememberView();
    later(() => {
      showView();
      replay(down, event);
    });
  });
  listen("pointercancel", () => {
    state.down = null;
  });
};
