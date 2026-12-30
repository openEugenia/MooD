/** Requests to an AI: a prompt, an output format checked by the program, and a fallback. */
import { z } from "zod";
import { AiError } from "./errors.ts";

/** A model chosen by the user. MooD depends on no provider: the application gives this object. */
export interface AiProvider {
  /** Name of the model, stored with what it writes. */
  readonly model: string;
  /**
   * Answers a prompt with a value that follows `schema` (a JSON Schema, of any type: a provider
   * that only accepts objects has to wrap it).
   */
  generate(request: AiRequest): Promise<unknown>;
}

export interface AiRequest {
  prompt: string;
  schema: Record<string, unknown>;
}

export interface AiCall<T extends z.ZodType> {
  prompt: string;
  /** Format of the answer, checked before it is used. */
  output: T;
  /** The answer when no model is available. */
  fallback: () => z.output<T> | Promise<z.output<T>>;
}

/**
 * Asks the model, and checks its answer. Without a model, the fallback answers. A model that fails
 * or breaks the format is an error, never silently replaced by the fallback.
 */
export async function askAi<T extends z.ZodType>(
  provider: AiProvider | undefined,
  call: AiCall<T>,
): Promise<z.output<T>> {
  if (!provider) return call.fallback();
  const schema = z.toJSONSchema(call.output) as Record<string, unknown>;
  let answer: unknown;
  try {
    answer = await provider.generate({ prompt: call.prompt, schema });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new AiError(`${provider.model} did not answer: ${reason}`, { cause });
  }
  const checked = call.output.safeParse(answer);
  if (!checked.success) {
    throw new AiError(
      `The answer of ${provider.model} does not have the expected format: ${z.prettifyError(checked.error)}`,
    );
  }
  return checked.data;
}
