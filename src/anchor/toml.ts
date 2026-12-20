/** The few fields of a SEP-1 stellar.toml the anchor client needs. Not a general TOML parser: unknown lines are skipped. */
export interface AnchorToml {
  networkPassphrase: string | null;
  signingKey: string | null;
  webAuthEndpoint: string | null;
  transferServer: string | null;
  /** Assets the anchor lists. `issuer` is null for XLM. */
  currencies: Array<{ code: string; issuer: string | null }>;
}

export function readAnchorToml(text: string): AnchorToml {
  const top: Record<string, string> = {};
  const currencies: Array<Record<string, string>> = [];
  let into: Record<string, string> | null = top;
  for (const line of text.split(/\r?\n/)) {
    const table = /^\s*(\[\[?)\s*([A-Za-z0-9_.-]+)\s*\]\]?/.exec(line);
    if (table) {
      into = null;
      if (table[1] === "[[" && table[2] === "CURRENCIES") currencies.push(into = {});
      continue;
    }
    const pair = /^\s*([A-Za-z0-9_-]+)\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (into && pair && !Object.hasOwn(into, pair[1]!)) into[pair[1]!] = pair[2] ?? pair[3] ?? "";
  }
  return {
    networkPassphrase: top.NETWORK_PASSPHRASE ?? null,
    signingKey: top.SIGNING_KEY ?? null,
    webAuthEndpoint: top.WEB_AUTH_ENDPOINT ?? null,
    transferServer: top.TRANSFER_SERVER_SEP0024 ?? null,
    currencies: currencies.flatMap((c) => (c.code ? [{ code: c.code === "native" ? "XLM" : c.code, issuer: c.issuer ?? null }] : [])),
  };
}
