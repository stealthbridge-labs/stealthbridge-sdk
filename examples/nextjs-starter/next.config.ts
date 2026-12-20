import type { NextConfig } from "next";
import { PROVER_ISOLATION_HEADERS } from "@stealthbridge/sdk/private";

const config: NextConfig = {
  async headers() {
    return [
      // Document-Isolation-Policy lets the prover use every core (about 2x faster). Browsers without it prove on one.
      // Don't use COOP/COEP instead: they break popup wallets.
      { source: "/:path*", headers: Object.entries(PROVER_ISOLATION_HEADERS).map(([key, value]) => ({ key, value })) },
      // The pinned proving client never changes for a given version.
      { source: "/spp/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400" }] },
    ];
  },
};
export default config;
