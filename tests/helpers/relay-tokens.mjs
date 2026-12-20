/** Stand-in for `createRelayTokens`: hands out numbered tokens and records them. */
export function fakeTokens() {
  const taken = [];
  return { taken, available: async () => 9, refill: async () => 9, take: async () => { taken.push(`t${taken.length + 1}`); return taken.at(-1); } };
}
