/** The models of a repository, from the providers chosen by the user. */
import { z } from "zod";
import type { AiProvider, Embedder, Transcriber } from "../ai.ts";
import { ProviderError } from "./errors.ts";
import type { GenerateRequest, ModelProvider } from "./types.ts";

/** The model that answers prompts: `Repository.open(store, { ai: aiOf(provider) })`. */
export function aiOf(
  provider: ModelProvider,
  /** What to add to each request: the effort of the model, for example. */
  settings: Pick<GenerateRequest, "effort" | "maxTokens"> = {},
): AiProvider {
  const messages = (prompt: string): GenerateRequest["messages"] => [
    { role: "user", content: prompt },
  ];
  return {
    model: provider.info.model,
    async generate({ prompt, schema, signal }) {
      const { value } = await provider.json({
        ...settings,
        messages: messages(prompt),
        name: "answer",
        schema: z.object({ value: z.unknown() }),
        jsonSchema: inObject(schema),
        // A long answer comes piece by piece, so that the connection stays active.
        stream: true,
        ...(signal ? { signal } : {}),
      });
      return value;
    },
    stream: ({ prompt, signal }) =>
      provider.stream({
        ...settings,
        messages: messages(prompt),
        ...(signal ? { signal } : {}),
      }),
  };
}

/** Those APIs only answer with objects: a schema whose `value` is the one that is asked. */
function inObject(schema: Record<string, unknown>): Record<string, unknown> {
  // A tree refers to its own root, which is no longer the one of the schema.
  const moved = JSON.stringify(schema).replaceAll('"$ref":"#"', '"$ref":"#/$defs/value"');
  const { $schema: _, $defs, ...value } = JSON.parse(moved) as Record<string, unknown>;
  const isTree = moved.includes('"$ref":"#/$defs/value"');
  return {
    type: "object",
    properties: { value: isTree ? { $ref: "#/$defs/value" } : value },
    required: ["value"],
    additionalProperties: false,
    ...($defs || isTree ? { $defs: { ...($defs as object), ...(isTree ? { value } : {}) } } : {}),
  };
}

/** The model that computes embeddings: `{ embedder: embedderOf(provider) }`. */
export function embedderOf(provider: ModelProvider): Embedder {
  const embed = provider.embed?.bind(provider);
  if (!embed) throw unable(provider, "compute embeddings");
  return { model: provider.info.model, embed };
}

/** The model that transcribes recordings: `{ transcriber: transcriberOf(provider) }`. */
export function transcriberOf(provider: ModelProvider): Transcriber {
  const transcribe = provider.transcribe?.bind(provider);
  if (!transcribe) throw unable(provider, "transcribe recordings");
  return {
    model: provider.info.model,
    transcribe: ({ name, bytes }) => transcribe(new Blob([bytes.slice()]), { name }),
  };
}

const unable = ({ info }: ModelProvider, what: string): ProviderError =>
  new ProviderError("config", `${info.label} does not ${what}: choose another provider for that.`);
