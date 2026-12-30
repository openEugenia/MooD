/**
 * Claude, called from the browser or from Node.js with the key of the user, through the official
 * SDK: the app installs `@anthropic-ai/sdk` if it offers this provider.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { ProviderError } from "./errors.ts";
import type { Effort, GenerateRequest, JsonRequest, ModelProvider, ProviderInfo } from "./types.ts";

type SDK = typeof import("@anthropic-ai/sdk");

/** The SDK is only loaded on the first call: it is heavy for a web page. */
let sdkPromise: Promise<SDK> | null = null;
function loadSdk(): Promise<SDK> {
  sdkPromise ??= import("@anthropic-ai/sdk");
  return sdkPromise;
}

/** Server-side fallback to another model on refusal (recommended option). */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that accept `fallbacks: "default"`. */
export function supportsServerFallback(model: string): boolean {
  return /^claude-(fable|mythos|opus)-5(?:-|$)/.test(model) || model === "claude-sonnet-5-5";
}

/** Models that accept `output_config.effort`. */
export function supportsEffort(model: string): boolean {
  return (
    /^claude-(fable|mythos|opus|sonnet|haiku)-5(?:-|$)/.test(model) ||
    /^claude-opus-4-[678](?:-|$)/.test(model) ||
    /^claude-sonnet-4-6(?:-|$)/.test(model)
  );
}

export interface AnthropicProviderOptions {
  /**
   * API key. In the browser it is required; on the command line, the SDK can also find the
   * credentials by itself (ANTHROPIC_API_KEY, `ant auth login` profile).
   */
  apiKey?: string;
  model: string;
  baseURL?: string;
  label?: string;
  fetch?: typeof fetch;
}

export class AnthropicProvider implements ModelProvider {
  readonly info: ProviderInfo;
  readonly #options: AnthropicProviderOptions;
  #client: Promise<Anthropic> | undefined;

  constructor(options: AnthropicProviderOptions) {
    if (!options.model) throw new ProviderError("config", "Missing model name.");
    this.#options = options;
    this.info = {
      kind: "anthropic",
      label: options.label ?? "Claude (Anthropic)",
      model: options.model,
      local: false,
    };
  }

  #sdk(): Promise<Anthropic> {
    this.#client ??= loadSdk().then(
      (sdk) =>
        new sdk.default({
          ...(this.#options.apiKey ? { apiKey: this.#options.apiKey } : {}),
          // The key belongs to the user and only leaves their browser to reach the API.
          dangerouslyAllowBrowser: true,
          maxRetries: 2,
          ...(this.#options.baseURL ? { baseURL: this.#options.baseURL } : {}),
          ...(this.#options.fetch ? { fetch: this.#options.fetch } : {}),
        }),
    );
    return this.#client;
  }

  #params(
    request: GenerateRequest,
    effort: Effort | undefined,
    maxTokens: number,
  ): MessageCreateParamsNonStreaming {
    const model = this.info.model;
    const params: MessageCreateParamsNonStreaming = {
      model,
      max_tokens: request.maxTokens ?? maxTokens,
      ...(request.system ? { system: request.system } : {}),
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (effort && supportsEffort(model)) params.output_config = { effort };
    if (supportsServerFallback(model)) {
      params.betas = [FALLBACK_BETA];
      params.fallbacks = "default";
    }
    if (request.cache) params.cache_control = { type: "ephemeral" };
    return params;
  }

  async complete(request: GenerateRequest): Promise<string> {
    try {
      const client = await this.#sdk();
      const message = await client.beta.messages.create(
        this.#params(request, request.effort, 16000),
        request.signal ? { signal: request.signal } : undefined,
      );
      return textOf(checkStop(message));
    } catch (error) {
      throw mapError(error, await loadSdk().catch(() => null));
    }
  }

  async *stream(request: GenerateRequest): AsyncGenerator<string> {
    try {
      const client = await this.#sdk();
      const stream = client.beta.messages.stream(
        this.#params(request, request.effort, 64000),
        request.signal ? { signal: request.signal } : undefined,
      );
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          yield event.delta.text;
        }
      }
      checkStop(await stream.finalMessage());
    } catch (error) {
      throw mapError(error, await loadSdk().catch(() => null));
    }
  }

  async json<T>(request: JsonRequest<T>): Promise<T> {
    try {
      const params = this.#params(request, request.effort, 16000);
      const client = await this.#sdk();
      const message = await client.beta.messages.parse(
        {
          ...params,
          output_config: { ...params.output_config, format: await formatOf(request) },
        },
        request.signal ? { signal: request.signal } : undefined,
      );
      checkStop(message);
      if (message.parsed_output === null || message.parsed_output === undefined) {
        throw new ProviderError(
          "invalid_output",
          "The model's answer does not have the expected format.",
        );
      }
      return request.jsonSchema
        ? request.schema.parse(message.parsed_output)
        : (message.parsed_output as T);
    } catch (error) {
      throw mapError(error, await loadSdk().catch(() => null));
    }
  }

  async countTokens(request: GenerateRequest): Promise<number> {
    try {
      const client = await this.#sdk();
      const result = await client.beta.messages.countTokens({
        model: this.info.model,
        ...(request.system ? { system: request.system } : {}),
        messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      });
      return result.input_tokens;
    } catch (error) {
      throw mapError(error, await loadSdk().catch(() => null));
    }
  }
}

async function formatOf<T>({ schema, jsonSchema }: JsonRequest<T>) {
  if (jsonSchema) {
    const { betaJSONSchemaOutputFormat } =
      await import("@anthropic-ai/sdk/helpers/beta/json-schema");
    return betaJSONSchemaOutputFormat({ ...jsonSchema, type: "object" });
  }
  const { betaZodOutputFormat } = await import("@anthropic-ai/sdk/helpers/beta/zod");
  return betaZodOutputFormat(schema);
}

function textOf(message: BetaMessage): string {
  return message.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
}

/** Checks the stop reason before reading the content. */
function checkStop<M extends BetaMessage>(message: M): M {
  if (message.stop_reason === "refusal") {
    const details = message.stop_details;
    const why = details?.type === "refusal" ? details.explanation : null;
    throw new ProviderError(
      "refusal",
      `The model refused to process this request${why ? `: ${why}` : "."}`,
    );
  }
  return message;
}

/** The errors of the SDK, from the most specific to the most general. */
function mapError(error: unknown, sdk: SDK | null): ProviderError {
  if (error instanceof ProviderError) return error;
  if (!sdk)
    return new ProviderError("network", "Cannot load the Anthropic client.", { cause: error });
  const {
    AnthropicError,
    APIConnectionError,
    APIError,
    APIUserAbortError,
    AuthenticationError,
    BadRequestError,
    InternalServerError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
  } = sdk;
  if (error instanceof APIUserAbortError) {
    return new ProviderError("aborted", "Request cancelled.", { cause: error });
  }
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) {
    return new ProviderError("auth", "Anthropic refuses the API key: check it.", {
      cause: error,
      status: error.status,
    });
  }
  if (error instanceof RateLimitError) {
    return new ProviderError("rate_limit", "Anthropic rate limit reached: try again in a moment.", {
      cause: error,
      status: error.status,
    });
  }
  if (error instanceof NotFoundError) {
    return new ProviderError("config", "Unknown Claude model: check its name.", {
      cause: error,
      status: error.status,
    });
  }
  if (error instanceof BadRequestError) {
    return new ProviderError("other", `Request refused by the Anthropic API: ${error.message}`, {
      cause: error,
      status: error.status,
    });
  }
  if (error instanceof InternalServerError) {
    return new ProviderError(
      "overloaded",
      "The Anthropic API is overloaded or unavailable: try again later.",
      {
        cause: error,
        status: error.status,
      },
    );
  }
  if (error instanceof APIConnectionError) {
    return new ProviderError("network", "Cannot reach the Anthropic API: check your connection.", {
      cause: error,
    });
  }
  if (error instanceof APIError) {
    return new ProviderError("other", `Anthropic API error: ${error.message}`, {
      cause: error,
      ...(error.status !== undefined ? { status: error.status } : {}),
    });
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new ProviderError("aborted", "Request cancelled.", { cause: error });
  }
  // The answer was cut off, most often: what remains is not a valid value.
  const isBroken = error instanceof AnthropicError && /structured output/.test(error.message);
  if (isBroken || error instanceof SyntaxError)
    return new ProviderError(
      "invalid_output",
      "The model's answer does not have the expected format.",
      { cause: error },
    );
  return new ProviderError("other", error instanceof Error ? error.message : String(error), {
    cause: error,
  });
}
