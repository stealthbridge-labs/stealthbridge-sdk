import { PrivateError } from "./errors.js";
import type { DecimalAmount } from "./types.js";

/** Decimal string → base units. Rejects floats, signs, exponents and excess places. */
export function toBaseUnits(amount: DecimalAmount, decimals = 7): bigint {
  if (typeof amount !== "string" || !/^\d{1,19}(\.\d+)?$/.test(amount.trim())) {
    throw new PrivateError("INVALID_INPUT", "Enter an amount like 12.5.");
  }
  const [whole = "0", frac = ""] = amount.trim().split(".");
  if (frac.length > decimals) throw new PrivateError("INVALID_INPUT", `Use at most ${decimals} decimal places.`);
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  if (units <= 0n) throw new PrivateError("INVALID_INPUT", "The amount must be more than zero.");
  return units;
}

/** Base units → shortest decimal string ("12.5", "0.0000001", "3"). */
export function fromBaseUnits(units: bigint, decimals = 7): DecimalAmount {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const scale = 10n ** BigInt(decimals);
  const frac = (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${abs / scale}${frac ? `.${frac}` : ""}`;
}
