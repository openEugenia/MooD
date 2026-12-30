/** Requests to an AI: a prompt, an output format checked by the program, and a fallback. */
import { z } from "zod";
import { AiError } from "./errors.ts";

/**
 * A model chosen by the user. The application gives this object: its own, or the one that
 * `@openeugenia/mood/providers` makes for Claude, for a local model, or for a compatible service.
 */
export interface AiProvider {
  /** Name of the model, stored with what it writes. */
  readonly model: string;
  /**
   * Answers a prompt with a value that follows `schema` (a JSON Schema, of any type: a provider
   * that only accepts objects has to wrap it). An answer cut off by the maximum length is an
   * `AiError` with the reason `format`, so that a long text can be read in smaller parts.
   */
  generate(request: AiRequest): Promise<unknown>;
  /**
   * Answers a prompt with a text, piece by piece, so that an answer is shown while it is written.
   * Without this method, `generate` is used, and the answer is shown when it is complete.
   */
  stream?(request: Omit<AiRequest, "schema">): AsyncIterable<string>;
}

export interface AiRequest {
  prompt: string;
  schema: Record<string, unknown>;
  /** The user may stop the request. */
  signal?: AbortSignal;
}

/** For a method that writes a text while the user watches. */
export interface WritingOptions {
  /** Called with the beginning of the text, longer each time. */
  onText?: (text: string) => void;
  signal?: AbortSignal;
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
  call: Pick<AiCall<T>, "prompt" | "output"> & { signal?: AbortSignal },
): Promise<z.output<T>> {
  const schema = z.toJSONSchema(call.output) as Record<string, unknown>;
  const signal = call.signal ? { signal: call.signal } : {};
  let answer: unknown;
  try {
    answer = await provider.generate({ prompt: call.prompt, schema, ...signal });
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

/** Asks the model for a text, and shows it as it is written if the model can. */
export async function writeText(
  provider: AiProvider,
  prompt: string,
  { onText, signal }: WritingOptions = {},
): Promise<string> {
  const output = z.string().trim().min(1);
  const request = { prompt, ...(signal ? { signal } : {}) };
  if (!onText || !provider.stream) return requestAi(provider, { ...request, output });
  let text = "";
  try {
    for await (const piece of provider.stream(request)) {
      signal?.throwIfAborted();
      text += piece;
      onText(text);
    }
  } catch (cause) {
    throw failure(provider.model, cause);
  }
  if (text.trim() === "")
    throw new AiError(`${provider.model} wrote nothing.`, { reason: "format" });
  return text.trim();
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

/** A model chosen by the user that turns texts into vectors, to compare their meanings. */
export interface Embedder {
  /** Name of the model, stored with the embeddings: two models cannot be compared. */
  readonly model: string;
  /** Returns the vector of each text, in the same order. */
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export interface EmbedTextsOptions {
  /** The user may stop the requests. */
  signal?: AbortSignal;
  /** Called after each request, with the number of texts already done. */
  onProgress?: (progress: { done: number; total: number }) => void;
}

/** The vectors of texts, in the same order, in as many requests as needed. */
export async function embedTexts(
  embedder: Embedder,
  texts: readonly string[],
  options: EmbedTextsOptions = {},
): Promise<number[][]> {
  const vectors: number[][] = [];
  // Some providers refuse an empty text.
  const written = texts.map((text) => text.trim() || "(empty)");
  for (const batch of batches(written, (text) => text)) {
    vectors.push(...(await embedBatch(embedder, batch, options.signal)));
    options.onProgress?.({ done: vectors.length, total: texts.length });
  }
  return vectors;
}

/** At most 32 texts and 40,000 characters in a request (about 10,000 tokens). */
export function batches<T>(items: readonly T[], textOf: (item: T) => string): T[][] {
  const out: T[][] = [];
  let size = 0;
  for (const item of items) {
    const { length } = textOf(item);
    const batch = out.at(-1);
    if (!batch || batch.length >= 32 || size + length > 40_000) {
      out.push([item]);
      size = length;
    } else {
      batch.push(item);
      size += length;
    }
  }
  return out;
}

/** The vectors of the texts of one request. */
export async function embedBatch(
  embedder: Embedder,
  texts: string[],
  signal?: AbortSignal,
): Promise<number[][]> {
  let vectors: number[][];
  try {
    signal?.throwIfAborted();
    vectors = await embedder.embed(texts, signal);
  } catch (cause) {
    throw failure(embedder.model, cause);
  }
  const isVector = (v: unknown): boolean =>
    Array.isArray(v) && v.length > 0 && v.every((x) => Number.isFinite(x));
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every(isVector))
    throw new AiError(`${embedder.model} did not return a vector for each text.`, {
      reason: "format",
    });
  return vectors;
}

/** (An error that a provider already explains is left as it is.) */
function failure(model: string, cause: unknown): AiError {
  if (cause instanceof AiError) return cause;
  const message = cause instanceof Error ? cause.message : String(cause);
  return new AiError(`${model} did not answer: ${message}`, { cause });
}
