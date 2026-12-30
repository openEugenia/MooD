/** An operation that the rules of MooD do not allow, explained to the user. */
export class MoodError extends Error {
  override name = "MoodError";
}

/** A request to a model did not succeed. */
export class AiError extends Error {
  override name = "AiError";
  /**
   * `failed`: no answer. `format`: an answer that is cut off, or that does not have the expected
   * format; asking for less at once may help.
   */
  readonly reason: "failed" | "format";

  constructor(message: string, options: ErrorOptions & { reason?: "failed" | "format" } = {}) {
    super(message, options);
    this.reason = options.reason ?? "failed";
  }
}

/** A file changed in the store since it was read: saving would lose that change. */
export class ConflictError extends Error {
  override name = "ConflictError";
  readonly paths: readonly string[];

  constructor(paths: readonly string[]) {
    super(`These files changed since they were read, nothing was saved: ${paths.join(", ")}.`);
    this.paths = paths;
  }
}
