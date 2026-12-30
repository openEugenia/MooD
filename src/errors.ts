/** An operation that the rules of MooD do not allow, explained to the user. */
export class MoodError extends Error {
  override name = "MoodError";
}

/** The model failed, or its answer does not have the expected format. */
export class AiError extends Error {
  override name = "AiError";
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
