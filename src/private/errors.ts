import type { PrivateErrorCode } from "./types.js";

/** Every failure from `@stealthbridge/sdk/private` is a PrivateError with a stable code. */
export class PrivateError extends Error {
  override readonly name = "PrivateError";
  readonly code: PrivateErrorCode;

  constructor(code: PrivateErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
  }
}

export function isPrivateError(value: unknown, code?: PrivateErrorCode): value is PrivateError {
  return value instanceof PrivateError && (code === undefined || value.code === code);
}
