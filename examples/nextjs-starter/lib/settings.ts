/** Public settings. Testnet only. Change them in .env.local (see .env.example). */
export const RPC_URL = process.env.NEXT_PUBLIC_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
export const HORIZON_URL = process.env.NEXT_PUBLIC_HORIZON_URL || "https://horizon-testnet.stellar.org";
export const HISTORY_URL = process.env.NEXT_PUBLIC_HISTORY_URL || "https://stealthbridge-backend.vercel.app/v1/history";
