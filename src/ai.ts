/** Requests to an AI: a prompt, an output format checked by the program, and a fallback. */
import { z } from "zod";
import { AiError } from "./errors.ts";

/** A model chosen by the user. MooD depends on no provider: the application gives this object. */
export interface AiProvider {
  /** Name of the model, stored with what it writes. */
  readonly model: string;
  /**
   * Answers a prompt with a value that follows `schema` (a JSON Schema, of any type: a provider
   * that only accepts objects has to wrap it). An answer cut off by the maximum length is an
   * `AiError` with the reason `format`, so that a long text can be read in smaller parts.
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

/** Asks the model, or uses the fallback if there is none. */
export async function askAi<T extends z.ZodType>(
  provider: AiProvider | undefined,
  call: AiCall<T>,
): Promise<z.output<T>> {
  return provider ? requestAi(provider, call) : call.fallback();
}

/**
 * Asks the model, and checks its answer. A model that fails or breaks the format is an error,
 * never silently replaced by a fallback.
 */
export async function requestAi<T extends z.ZodType>(
  provider: AiProvider,
  call: Pick<AiCall<T>, "prompt" | "output">,
): Promise<z.output<T>> {
  const schema = z.toJSONSchema(call.output) as Record<string, unknown>;
  let answer: unknown;
  try {
    answer = await provider.generate({ prompt: call.prompt, schema });
  } catch (cause) {
    throw failure(provider.model, cause);
  }
  const checked = call.output.safeParse(answer);
  if (!checked.success) {
    throw new AiError(
      `The answer of ${provider.model} does not have the expected format: ${z.prettifyError(checked.error)}`,
      { reason: "format" },
    );
  }
  return checked.data;
}

/** A model chosen by the user to write down what is said in a recording. */
export interface Transcriber {
  /** Name of the model, stored with the transcription. */
  readonly model: string;
  /** Returns the text of an audio or video file. */
  transcribe(recording: { name: string; bytes: Uint8Array }): Promise<string>;
}

export async function transcribe(
  transcriber: Transcriber,
  recording: { name: string; bytes: Uint8Array },
): Promise<string> {
  let text: string;
  try {
    text = await transcriber.transcribe(recording);
  } catch (cause) {
    throw failure(transcriber.model, cause);
  }
  if (text.trim() === "")
    throw new AiError(`${transcriber.model} understood nothing in “${recording.name}”.`, {
      reason: "format",
    });
  return text;
}

function failure(model: string, cause: unknown): AiError {
  const message = cause instanceof Error ? cause.message : String(cause);
  const reason = cause instanceof AiError ? cause.reason : "failed";
  return new AiError(`${model} did not answer: ${message}`, { cause, reason });
}
