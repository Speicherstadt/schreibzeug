import type { CollabChannel, CoreState } from "@schreibzeug/editor-core";
import { collabMessageSchema } from "@schreibzeug/files-api";
import { useCallback, useEffect, useState } from "react";

const CLOSING = "schreibzeug:closing";

/** Die Ankündigung des Servers, dass er herunterfährt (files-api collab.ts), oder null für jede andere Nachricht. */
const closingOf = (json: string) => {
  // Das ganze Protokoll kann Megabytes groß sein: nur lesen, was es sein kann.
  if (!json.includes(CLOSING)) return null;
  const message = collabMessageSchema.safeParse(JSON.parse(json)).data;
  return message?.type === CLOSING ? message : null;
};

/**
 * Was der Server ankündigt, bevor er endet (apps/server shutdown.ts): `saveAfter`, nach wie vielen ms dieser
 * Editor speichern soll, bis er es mit `answer` getan hat, und `restarting`, bis er wieder verbunden ist.
 */
export const useServerClosing = (
  channel: Pick<CollabChannel, "observe"> | undefined,
  { status, document }: Pick<CoreState, "status" | "document">,
) => {
  const [closing, setClosing] = useState<{ saveAfter?: number | undefined } | null>(null);
  useEffect(
    () =>
      channel?.observe((json) => {
        const message = closingOf(json);
        if (message) setClosing(message);
      }),
    [channel],
  );
  const isUp = status === "ready" && document.connected;
  useEffect(() => {
    if (isUp) setClosing(null);
  }, [isUp]);
  const answer = useCallback(() => setClosing((current) => current && {}), []);
  return { restarting: closing !== null, saveAfter: closing?.saveAfter, answer };
};
