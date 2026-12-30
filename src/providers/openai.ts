/**
 * Providers compatible with the API of OpenAI: Mistral, most of the others, and the local servers
 * such as Ollama.
 */
import { z } from "zod";
import { ProviderError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { readSSE } from "./sse.ts";
import type {
  GenerateRequest,
  JsonRequest,
  ModelProvider,
  ProviderInfo,
  ProviderKind,
  ReasoningEffort,
  TranscribeOptions,
} from "./types.ts";

export interface OpenAICompatibleOptions {
  kind: Exclude<ProviderKind, "anthropic">;
  baseUrl: string;
  model: string;
  apiKey?: string;
  label?: string;
  /** Forces the local flag (otherwise deduced from the URL). */
  local?: boolean;
  /** Reasoning of the model (`reasoning_effort`), for the models that support it. */
  reasoningEffort?: ReasoningEffort;
  fetch?: typeof fetch;
}

/** True for a server on this device or on the local network. */
export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}

interface ChatChoice {
  message?: { content?: unknown };
  delta?: { content?: unknown };
  finish_reason?: string | null;
}

/**
 * Text of a message: a string, or, for reasoning models (Mistral Large 4, Magistral…), a list
 * of chunks whose `text` parts form the answer (the `thinking` parts are left out).
 */
export function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((chunk: unknown) => {
      if (typeof chunk === "string") return chunk;
      if (!chunk || typeof chunk !== "object") return "";
      const c = chunk as { type?: unknown; text?: unknown };
      return c.type === "text" && typeof c.text === "string" ? c.text : "";
    })
    .join("");
}

function truncated(label: string): ProviderError {
  return new ProviderError(
    "invalid_output",
    `${label}: the answer was cut off (maximum length reached).`,
    { cause: "length" },
  );
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly info: ProviderInfo;
  readonly #baseUrl: string;
  readonly #apiKey: string | undefined;
  readonly #reasoningEffort: ReasoningEffort | undefined;
  readonly #fetch: typeof fetch;

  constructor(options: OpenAICompatibleOptions) {
    if (!options.model) throw new ProviderError("config", "Missing model name.");
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#apiKey = options.apiKey || undefined;
    this.#reasoningEffort = options.reasoningEffort;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.info = {
      kind: options.kind,
      label:
        options.label ?? (options.kind === "ollama" ? "Ollama (local)" : "OpenAI-compatible API"),
      model: options.model,
      local: options.local ?? (options.kind === "ollama" || isLocalUrl(this.#baseUrl)),
    };
  }

  #messages(request: GenerateRequest): { role: string; content: string }[] {
    return [
      ...(request.system ? [{ role: "system", content: request.system }] : []),
      ...request.messages,
    ];
  }

  async #post(
    body: Record<string, unknown> | FormData,
    signal?: AbortSignal,
    endpoint = "/chat/completions",
  ): Promise<Response> {
    if (endpoint === "/chat/completions" && this.#reasoningEffort && !(body instanceof FormData)) {
      body = { ...body, reasoning_effort: this.#reasoningEffort };
    }
    const payload: BodyInit = body instanceof FormData ? body : JSON.stringify(body);
    const form = body instanceof FormData;
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${endpoint}`, {
        method: "POST",
        headers: {
          // (A form sets its own content type, with its boundary.)
          ...(form ? {} : { "content-type": "application/json" }),
          ...(this.#apiKey ? { authorization: `Bearer ${this.#apiKey}` } : {}),
        },
        body: payload,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new ProviderError("aborted", "Request cancelled.", { cause: error });
      }
      const hint =
        this.info.kind === "ollama"
          ? " Check that Ollama is running and allows the app's origin (OLLAMA_ORIGINS variable)."
          : "";
      throw new ProviderError(
        "network",
        `Cannot reach ${this.info.label} (${this.#baseUrl}).${hint}`,
        {
          cause: error,
        },
      );
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw httpError(response.status, text, this.info.label);
    }
    return response;
  }

  async complete(request: GenerateRequest): Promise<string> {
    const response = await this.#post(
      {
        model: this.info.model,
        messages: this.#messages(request),
        max_tokens: request.maxTokens ?? 16000,
        stream: false,
      },
      request.signal,
    );
    const data = (await response.json()) as { choices?: ChatChoice[] };
    return messageText(data.choices?.[0]?.message?.content).trim();
  }

  async *stream(request: GenerateRequest): AsyncGenerator<string> {
    const response = await this.#post(
      {
        model: this.info.model,
        messages: this.#messages(request),
        max_tokens: request.maxTokens ?? 16000,
        stream: true,
      },
      request.signal,
    );
    if (!response.body) throw new ProviderError("network", "Empty response from the provider.");
    for await (const event of readSSE(response.body)) {
      if (event.data === "[DONE]") break;
      let chunk: { choices?: ChatChoice[] };
      try {
        chunk = JSON.parse(event.data) as { choices?: ChatChoice[] };
      } catch {
        continue;
      }
      const text = messageText(chunk.choices?.[0]?.delta?.content);
      if (text) yield text;
    }
  }

  async json<T>(request: JsonRequest<T>): Promise<T> {
    const schema = request.jsonSchema ?? z.toJSONSchema(request.schema, { target: "draft-7" });
    const formats: (Record<string, unknown> | undefined)[] = [
      { type: "json_schema", json_schema: { name: request.name, schema, strict: true } },
      { type: "json_object" },
      undefined,
    ];
    const format = `Answer only with a JSON object matching this schema:\n${JSON.stringify(schema)}`;
    const system = request.system ? `${request.system}\n\n${format}` : format;
    let lastError: unknown;
    for (const response_format of formats) {
      let text: string;
      try {
        const response = await this.#post(
          {
            model: this.info.model,
            messages: this.#messages({ ...request, system }),
            max_tokens: request.maxTokens ?? 16000,
            stream: request.stream === true,
            ...(response_format ? { response_format } : {}),
          },
          request.signal,
        );
        let finish: string | null | undefined;
        if (request.stream) {
          if (!response.body)
            throw new ProviderError("network", "Empty response from the provider.");
          text = "";
          for await (const event of readSSE(response.body)) {
            if (event.data === "[DONE]") break;
            let chunk: { choices?: ChatChoice[] };
            try {
              chunk = JSON.parse(event.data) as { choices?: ChatChoice[] };
            } catch {
              continue;
            }
            const choice = chunk.choices?.[0];
            text += messageText(choice?.delta?.content);
            finish = choice?.finish_reason ?? finish;
          }
        } else {
          const data = (await response.json()) as { choices?: ChatChoice[] };
          finish = data.choices?.[0]?.finish_reason;
          text = messageText(data.choices?.[0]?.message?.content);
        }
        // A truncated answer would be just as truncated in another format: give up now.
        if (finish === "length") throw truncated(this.info.label);
      } catch (error) {
        // Output format not supported: try the next one.
        if (error instanceof ProviderError && error.status === 400) {
          lastError = error;
          continue;
        }
        throw error;
      }
      try {
        const parsed = request.schema.safeParse(extractJson(text));
        if (parsed.success) return parsed.data;
        lastError = parsed.error;
      } catch (error) {
        lastError = error;
      }
    }
    throw new ProviderError(
      "invalid_output",
      "The model's answer does not have the expected format.",
      {
        cause: lastError,
      },
    );
  }

  /** Vectors of the texts (`/embeddings`), in the same order. */
  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    const response = await this.#post(
      { model: this.info.model, input: texts },
      signal,
      "/embeddings",
    );
    const data = (await response.json()) as { data?: { index?: number; embedding?: unknown }[] };
    const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== texts.length || rows.some((r) => !Array.isArray(r.embedding))) {
      throw new ProviderError(
        "invalid_output",
        `${this.info.label} did not return one embedding per text: check that "${this.info.model}" is an embedding model.`,
      );
    }
    return rows.map((r) => r.embedding as number[]);
  }

  /**
   * Transcription of a recording (`/audio/transcriptions`: Voxtral at Mistral, Whisper
   * elsewhere): its text, as said.
   */
  async transcribe(audio: Blob, options: TranscribeOptions = {}): Promise<string> {
    const form = new FormData();
    form.append("model", this.info.model);
    form.append("file", audio, options.name || "audio");
    if (options.language) form.append("language", options.language);
    const response = await this.#post(form, options.signal, "/audio/transcriptions");
    const data = (await response.json()) as { text?: unknown };
    if (typeof data.text !== "string") {
      throw new ProviderError(
        "invalid_output",
        `${this.info.label} did not return a transcription: check that "${this.info.model}" is a transcription model.`,
      );
    }
    return data.text.trim();
  }

  async countTokens(request: GenerateRequest): Promise<number> {
    // Estimate: about 4 characters per token.
    const chars =
      (request.system?.length ?? 0) + request.messages.reduce((n, m) => n + m.content.length, 0);
    return Math.ceil(chars / 4);
  }
}

function httpError(status: number, body: string, label: string): ProviderError {
  let detail = body;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string };
    detail = typeof parsed.error === "string" ? parsed.error : (parsed.error?.message ?? body);
  } catch {
    // non-JSON body
  }
  detail = detail.slice(0, 300);
  if (status === 401 || status === 403) {
    return new ProviderError("auth", `${label} refuses the API key: check it.`, {
      status,
    });
  }
  if (status === 404) {
    return new ProviderError("config", `${label}: model or URL not found (${detail}).`, {
      status,
    });
  }
  if (status === 429) {
    return new ProviderError("rate_limit", `${label}: rate limit reached, try again later.`, {
      status,
    });
  }
  if (status >= 500) {
    return new ProviderError("overloaded", `${label} is unavailable (${status}).`, { status });
  }
  return new ProviderError("other", `${label} refused the request (${status}): ${detail}`, {
    status,
  });
}
