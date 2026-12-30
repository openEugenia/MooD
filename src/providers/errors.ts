/** Errors of the providers, explained to the user. */
import { AiError } from "../errors.ts";

export type ProviderErrorKind =
  | "auth"
  | "rate_limit"
  | "overloaded"
  | "network"
  | "refusal"
  | "invalid_output"
  | "privacy"
  | "config"
  | "aborted"
  | "other";

export class ProviderError extends AiError {
  override name = "ProviderError";
  readonly kind: ProviderErrorKind;
  /** Status of the HTTP response, if there was one. */
  readonly status: number | undefined;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { cause?: unknown; status?: number } = {},
  ) {
    super(message, {
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      reason: kind === "invalid_output" ? "format" : "failed",
    });
    this.kind = kind;
    this.status = options.status;
  }
}

/** True if the user stopped the request. */
export function isAbortError(error: unknown): boolean {
  if (error instanceof ProviderError && error.kind === "aborted") return true;
  if (error instanceof AiError) return isAbortError(error.cause);
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}
