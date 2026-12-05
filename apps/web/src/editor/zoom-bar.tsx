import type { ViewCommands } from "@schreibzeug/editor-core";
import { Minus, Plus } from "lucide-react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { MenuButton } from "../ui/menu";
import { zoomGroups } from "./common-menus";

/** The sizes of the buttons: 40 px, so a finger hits them (the default toolbar buttons are 32). */
const TOUCH_TARGET = "h-10! min-w-10!";

/**
 * Zoom out, the value (a click opens the steps and the fit entries) and zoom in, under the
 * document. `view` is null until the engine is ready.
 */
export const ZoomBar = ({ view, zoom }: { view: ViewCommands | null; zoom: number | null }) => (
  <div
    role="toolbar"
    aria-label={m.zoom_bar_label()}
    className="flex shrink-0 items-center justify-end gap-1 border-t border-[var(--border)] px-2"
  >
    <Button
      variant="ghost"
      className={TOUCH_TARGET}
      aria-label={m.common_menus_zoom_out()}
      disabled={!view}
      onClick={() => view?.zoomOut()}
    >
      <Minus size={16} />
    </Button>
    <MenuButton
      variant="ghost"
      className={`${TOUCH_TARGET} min-w-16! tabular-nums`}
      label={m.zoom_bar_label()}
      groups={zoomGroups(view, zoom)}
      disabled={!view}
      align="right"
      up
    >
      {zoom === null ? "" : m.common_menus_zoom_percent({ percent: zoom })}
    </MenuButton>
    <Button
      variant="ghost"
      className={TOUCH_TARGET}
      aria-label={m.common_menus_zoom_in()}
      disabled={!view}
      onClick={() => view?.zoomIn()}
    >
      <Plus size={16} />
    </Button>
  </div>
);
