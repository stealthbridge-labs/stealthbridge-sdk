const chains = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` while no other tab (Web Locks) or caller in this page holds
 * `name`. With `busy`, throws that error at once instead of waiting.
 */
export async function exclusive<T>(name: string, fn: () => Promise<T>, busy?: () => Error): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) {
    return await locks.request(`stealthbridge:${name}`, busy ? { ifAvailable: true } : {}, async (lock) => {
      if (!lock && busy) throw busy();
      return fn();
    }) as T;
  }
  const before = chains.get(name);
  if (before && busy) throw busy();
  const run = (before ?? Promise.resolve()).then(fn, fn);
  const settled = run.then(() => undefined, () => undefined);
  chains.set(name, settled);
  try { return await run; } finally { if (chains.get(name) === settled) chains.delete(name); }
}
