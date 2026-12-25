/** A minimal external store: what React's useSyncExternalStore and a Solid signal both need. */
export type Store<S> = {
  get: () => S;
  set: (update: (state: S) => S) => void;
  subscribe: (listener: () => void) => () => void;
};

export const createStore = <S>(initial: S): Store<S> => {
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    get: () => state,
    set: (update) => {
      const next = update(state);
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** Wartet, bis der Zustand `holds` erfüllt, höchstens `limitMs`; ergibt, ob er es am Ende tut. */
export const waitFor = <S>(
  { get, subscribe }: Pick<Store<S>, "get" | "subscribe">,
  holds: (state: S) => boolean,
  limitMs?: number,
): Promise<boolean> =>
  new Promise((resolve) => {
    if (holds(get())) return resolve(true);
    const finish = (held: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(held);
    };
    const timer = limitMs === undefined ? undefined : setTimeout(() => finish(false), limitMs);
    const stop = subscribe(() => {
      if (holds(get())) finish(true);
    });
  });
