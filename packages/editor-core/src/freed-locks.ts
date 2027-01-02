/** Eine Sperre, wie das Relay sie nennt (apps/server collab/locks.ts `Lock`). */
type RelayLock = { block: unknown };

/** Die Kennung des Blocks; in Textdokumenten ist er selbst die Kennung. */
const keyOf = ({ block }: RelayLock): unknown => (block as { guid?: unknown } | null)?.guid ?? block;

/**
 * Merkt sich, von welchen Sperren die Engine weiß. Wird eine frei, während die Verbindung weg ist, hört sie es nicht,
 * und aus `auth` fügt sie danach nur hinzu, was dort steht (common/docscoapi.js `_onGetLock`): Die Zelle bliebe bis zum
 * Neuladen gesperrt, auch für „Rückgängig“ (#789).
 */
export const followFreedLocks = () => {
  const known = new Map<unknown, RelayLock>();
  /** Gibt nach `auth` zurück, was die Engine noch hören muss, sonst `null`. */
  return (message: unknown): { type: "releaseLock"; locks: RelayLock[] } | null => {
    const { type, locks } = (message ?? {}) as { type?: unknown; locks?: Record<string, RelayLock | null> };
    const named = Object.values(locks ?? {}).filter((lock) => lock !== null);
    if (type === "releaseLock" || type === "saveChanges") for (const lock of named) known.delete(keyOf(lock));
    if (type !== "getLock" && type !== "auth") return null;
    const held = new Set(named.map(keyOf));
    const freed = type === "auth" ? [...known].filter(([key]) => !held.has(key)) : [];
    for (const [key] of freed) known.delete(key);
    for (const lock of named) known.set(keyOf(lock), lock);
    return freed.length > 0 ? { type: "releaseLock", locks: freed.map(([, lock]) => lock) } : null;
  };
};
