/**
 * Models behind an API compatible with the one of OpenAI: Mistral, Ollama, vLLM, OpenAI… The
 * benchmark does not use `@openeugenia/mood/providers`: it asks for the same answer each time
 * (temperature 0), and its requests stay as they were for the results already published.
 */
import { AiError, type AiProvider, type Embedder } from "@openeugenia/mood";

export interface Api {
  /** For example `https://api.mistral.ai/v1`, or `http://localhost:11434/v1` for Ollama. */
  url: string;
  /** Not needed by a local server. */
  key: string | undefined;
}

async function post<T>(api: Api, path: string, body: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${api.url.replace(/\/+$/, "")}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(api.key ? { authorization: `Bearer ${api.key}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (response.ok) return (await response.json()) as T;
    const isTemporary = response.status === 429 || response.status >= 500;
    if (!isTemporary || attempt === 5)
      throw new AiError(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
  }
}

interface Completion {
  choices: { finish_reason: string; message: { content: string | null } }[];
}

export function aiProvider(api: Api, model: string): AiProvider {
  return {
    model,
    async generate({ prompt, schema }) {
      // These APIs only accept an object: the value is put in one.
      const { $schema: _, ...value } = schema;
      const completion = await post<Completion>(api, "/chat/completions", {
        model,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "answer",
            strict: true,
            schema: {
              type: "object",
              properties: { value },
              required: ["value"],
              additionalProperties: false,
            },
          },
        },
      });
      const choice = completion.choices[0];
      if (choice?.finish_reason === "length")
        throw new AiError("The answer was cut off.", { reason: "format" });
      try {
        return (JSON.parse(choice?.message.content ?? "") as { value: unknown }).value;
      } catch (cause) {
        throw new AiError("The answer is not JSON.", { reason: "format", cause });
      }
    },
  };
}

export function embedder(api: Api, model: string): Embedder {
  return {
    model,
    async embed(texts) {
      const { data } = await post<{ data: { index: number; embedding: number[] }[] }>(
        api,
        "/embeddings",
        { model, input: texts },
      );
      return [...data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
    },
  };
}
