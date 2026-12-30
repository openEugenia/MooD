import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, Recording, Reference } from "../src/index.ts";
import {
  aiOf,
  createProvider,
  embedderOf,
  isAbortError,
  isLocalUrl,
  ProviderError,
  selectProvider,
  transcriberOf,
} from "../src/providers/index.ts";
import { extractJson } from "../src/providers/json.ts";
import { messageText } from "../src/providers/openai.ts";
import { file, open } from "./helpers.ts";

const CLAUDE = "claude-opus-5-5";
const MISTRAL = "https://api.mistral.ai/v1";

/** A stream of events, as the APIs send it. */
function sse(events: { event?: string; data: unknown }[]): string {
  return events
    .map(({ event, data }) => {
      const text = typeof data === "string" ? data : JSON.stringify(data);
      return `${event ? `event: ${event}\n` : ""}data: ${text}\n\n`;
    })
    .join("");
}

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function mockFetch(responses: Response[]): { fetch: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const queue = [...responses];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    calls.push({
      url: request.url,
      headers: request.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    });
    const next = queue.shift();
    if (!next) throw new Error("No scripted response");
    return next;
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

function message(text: string, stop = "end_turn"): Response {
  return Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: CLAUDE,
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    stop_details:
      stop === "refusal" ? { type: "refusal", category: null, explanation: "non" } : null,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
}

describe("Anthropic provider", () => {
  it("sends the key, the effort and the server-side fallback", async () => {
    const { fetch, calls } = mockFetch([message("Bonjour")]);
    const provider = createProvider(
      { kind: "anthropic", model: CLAUDE, apiKey: "sk-test" },
      { fetch },
    );
    const text = await provider.complete({
      system: "S",
      messages: [{ role: "user", content: "Salut" }],
      effort: "low",
    });
    expect(text).toBe("Bonjour");
    const call = calls[0]!;
    expect(call.url).toContain("/v1/messages");
    expect(call.headers.get("authorization")).toBe("Bearer sk-test");
    expect(call.headers.get("anthropic-dangerous-direct-browser-access")).toBe("true");
    expect(call.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(call.body).toMatchObject({
      model: CLAUDE,
      system: "S",
      fallbacks: "default",
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Salut" }],
    });
    expect(call.body).not.toHaveProperty("temperature");
    expect(provider.info.local).toBe(false);
  });

  it("turns a refusal into an explicit error", async () => {
    const { fetch } = mockFetch([message("", "refusal")]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "sk" }, { fetch });
    await expect(
      provider.complete({ system: "S", messages: [{ role: "user", content: "x" }] }),
    ).rejects.toMatchObject({
      kind: "refusal",
    });
  });

  it("reports a refused key", async () => {
    const { fetch } = mockFetch([
      Response.json(
        { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
        { status: 401 },
      ),
    ]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "bad" }, { fetch });
    const error = await provider
      .complete({ system: "S", messages: [{ role: "user", content: "x" }] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe("auth");
  });

  it("validates a structured output", async () => {
    const { fetch, calls } = mockFetch([message('{"score": 0.3, "feedback": "Presque"}')]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "sk" }, { fetch });
    const result = await provider.json({
      system: "S",
      messages: [{ role: "user", content: "x" }],
      schema: z.object({ score: z.number(), feedback: z.string() }),
      name: "evaluation",
    });
    expect(result).toEqual({ score: 0.3, feedback: "Presque" });
    const format = (calls[0]!.body.output_config as { format: { type: string; schema: unknown } })
      .format;
    expect(format.type).toBe("json_schema");
  });

  it("streams the answer", async () => {
    const body = sse([
      {
        event: "message_start",
        data: {
          type: "message_start",
          message: {
            id: "m",
            type: "message",
            role: "assistant",
            model: CLAUDE,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 0 },
          },
        },
      },
      {
        event: "content_block_start",
        data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      },
      {
        event: "content_block_delta",
        data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bon" } },
      },
      {
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "jour" },
        },
      },
      { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
      {
        event: "message_delta",
        data: {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 2 },
        },
      },
      { event: "message_stop", data: { type: "message_stop" } },
    ]);
    const { fetch } = mockFetch([
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    ]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "sk" }, { fetch });
    let text = "";
    for await (const part of provider.stream({
      system: "S",
      messages: [{ role: "user", content: "x" }],
    }))
      text += part;
    expect(text).toBe("Bonjour");
  });

  it("only sends the fallback and the effort to models that accept them", async () => {
    const { fetch, calls } = mockFetch([message("ok")]);
    const provider = createProvider(
      { kind: "anthropic", apiKey: "sk", model: "claude-haiku-4-5" },
      { fetch },
    );
    await provider.complete({
      system: "S",
      messages: [{ role: "user", content: "x" }],
      effort: "low",
    });
    expect(calls[0]!.body).not.toHaveProperty("fallbacks");
    expect(calls[0]!.body).not.toHaveProperty("output_config");
  });
});

describe("OpenAI-compatible providers and Ollama", () => {
  it("calls /chat/completions with the system prompt", async () => {
    const { fetch, calls } = mockFetch([
      Response.json({ choices: [{ message: { content: " Salut " } }] }),
    ]);
    const provider = createProvider({ kind: "ollama", model: "llama3.1" }, { fetch });
    expect(provider.info.local).toBe(true);
    expect(
      await provider.complete({ system: "S", messages: [{ role: "user", content: "x" }] }),
    ).toBe("Salut");
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(calls[0]!.body.messages).toEqual([
      { role: "system", content: "S" },
      { role: "user", content: "x" },
    ]);
    expect(calls[0]!.headers.get("authorization")).toBeNull();
  });

  it("reads an SSE stream", async () => {
    const body = sse([
      { data: { choices: [{ delta: { content: "Bon" } }] } },
      { data: { choices: [{ delta: { content: "jour" } }] } },
      { data: "[DONE]" },
    ]);
    const { fetch } = mockFetch([new Response(body)]);
    const provider = createProvider(
      { kind: "openai", model: "m", apiKey: "k", baseUrl: "https://ia.example/v1/" },
      { fetch },
    );
    let text = "";
    for await (const part of provider.stream({
      system: "S",
      messages: [{ role: "user", content: "x" }],
    }))
      text += part;
    expect(text).toBe("Bonjour");
    expect(provider.info.local).toBe(false);
  });

  it("falls back on plain JSON mode if the schema is not supported", async () => {
    const { fetch, calls } = mockFetch([
      new Response("response_format json_schema non pris en charge", { status: 400 }),
      Response.json({ choices: [{ message: { content: 'Voici : {"ok": true}' } }] }),
    ]);
    const provider = createProvider({ kind: "ollama", model: "m" }, { fetch });
    const result = await provider.json({
      system: "S",
      messages: [{ role: "user", content: "x" }],
      schema: z.object({ ok: z.boolean() }),
      name: "t",
    });
    expect(result).toEqual({ ok: true });
    expect((calls[1]!.body.response_format as { type: string }).type).toBe("json_object");
  });

  it("explains how to allow the app when Ollama cannot be reached", async () => {
    const fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    const provider = createProvider({ kind: "ollama", model: "m" }, { fetch });
    await expect(
      provider.complete({ system: "S", messages: [{ role: "user", content: "x" }] }),
    ).rejects.toThrow(/OLLAMA_ORIGINS/);
  });
});

describe("embeddings", () => {
  const vectors = (n: number, offset = 0): { index: number; embedding: number[] }[] =>
    Array.from({ length: n }, (_, i) => ({ index: i, embedding: [offset + i, 1] }));

  it("calls Mistral's /embeddings and puts the vectors back in the order of the texts", async () => {
    const { fetch, calls } = mockFetch([Response.json({ data: [vectors(2)[1], vectors(2)[0]] })]);
    const provider = createProvider(
      { kind: "openai", model: "mistral-embed", apiKey: "k", baseUrl: MISTRAL },
      { fetch },
    );
    expect(provider.info.label).toBe("Mistral");
    expect(await provider.embed!(["a", "b"])).toEqual([
      [0, 1],
      [1, 1],
    ]);
    expect(calls[0]!.url).toBe("https://api.mistral.ai/v1/embeddings");
    expect(calls[0]!.body).toEqual({ model: "mistral-embed", input: ["a", "b"] });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer k");
  });

  it("refuses an answer that lacks one", async () => {
    const { fetch } = mockFetch([Response.json({ data: vectors(1) })]);
    const provider = createProvider({ kind: "openai", model: "m" }, { fetch });
    await expect(provider.embed!(["a", "b"])).rejects.toMatchObject({
      kind: "invalid_output",
      reason: "format",
    });
  });
});

describe("transcription of recordings", () => {
  it("sends the recording to Mistral's /audio/transcriptions, as a form", async () => {
    const requests: Request[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return Response.json({ text: " Hello. How are you? " });
    }) as typeof globalThis.fetch;
    const provider = createProvider(
      { kind: "openai", model: "voxtral-mini-latest", apiKey: "k", baseUrl: MISTRAL },
      { fetch },
    );
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
    expect(await provider.transcribe!(audio, { name: "talk.mp3", language: "en" })).toBe(
      "Hello. How are you?",
    );
    const request = requests[0]!;
    expect(request.url).toBe("https://api.mistral.ai/v1/audio/transcriptions");
    expect(request.headers.get("authorization")).toBe("Bearer k");
    expect(request.headers.get("content-type")).toMatch(/^multipart\/form-data/);
    const form = await request.formData();
    expect(form.get("model")).toBe("voxtral-mini-latest");
    expect(form.get("language")).toBe("en");
    const sent = form.get("file") as File;
    expect(sent.name).toBe("talk.mp3");
    expect(sent.size).toBe(3);
  });
});

describe("reasoning models (content in chunks)", () => {
  it("keeps the text of the answer, without the reasoning", async () => {
    expect(messageText("plain")).toBe("plain");
    expect(
      messageText([
        { type: "thinking", thinking: [{ type: "text", text: "hmm" }] },
        { type: "text", text: '{"a":' },
        { type: "text", text: "1}" },
      ]),
    ).toBe('{"a":1}');
    expect(messageText(null)).toBe("");

    const calls: Record<string, unknown>[] = [];
    const respond = (content: unknown, finish = "stop"): Response =>
      Response.json({ choices: [{ message: { content }, finish_reason: finish }] });
    const queue = [
      respond([
        { type: "thinking", thinking: [] },
        { type: "text", text: '{"name":"Paris"}' },
      ]),
      respond([{ type: "text", text: '{"name":' }], "length"),
    ];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return queue.shift()!;
    }) as typeof fetch;
    const provider = createProvider(
      {
        kind: "openai",
        baseUrl: "https://api.mistral.ai/v1",
        model: "mistral-large-latest",
        apiKey: "k",
      },
      { fetch: fetchImpl },
    );
    const { z } = await import("zod");
    const schema = z.object({ name: z.string() });
    expect(await provider.json({ system: "S", messages: [], schema, name: "city" })).toEqual({
      name: "Paris",
    });
    // A truncated answer is not requested again in another format.
    await expect(
      provider.json({ system: "S", messages: [], schema, name: "city" }),
    ).rejects.toMatchObject({
      kind: "invalid_output",
    });
    expect(calls).toHaveLength(2);
  });
});

describe("reasoning of the model", () => {
  it("sends the reasoning effort of the preset, only to chat requests", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({
        choices: [{ message: { content: "Paris" }, finish_reason: "stop" }],
        data: [{ index: 0, embedding: [1, 0] }],
      });
    }) as typeof fetch;
    const small = createProvider(
      {
        kind: "openai",
        baseUrl: "https://api.mistral.ai/v1",
        model: "mistral-small-latest",
        apiKey: "k",
        reasoningEffort: "none",
      },
      { fetch: fetchImpl },
    );
    await small.complete({ system: "S", messages: [] });
    await small.embed!(["text"]);
    const ministral = createProvider(
      { kind: "openai", baseUrl: "https://api.mistral.ai/v1", model: "ministral-8b-latest" },
      { fetch: fetchImpl },
    );
    await ministral.complete({ system: "S", messages: [] });
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(["none", undefined, undefined]);
  });
});

describe("long answers, streamed", () => {
  it("reads a JSON answer streamed in chunks, and reports one cut off", async () => {
    const events = (chunks: unknown[], finish: string): string =>
      [
        ...chunks.map((content, i) =>
          JSON.stringify({
            choices: [
              { delta: { content }, finish_reason: i === chunks.length - 1 ? finish : null },
            ],
          }),
        ),
        "[DONE]",
      ]
        .map((d) => `data: ${d}\n\n`)
        .join("");
    const bodies: Record<string, unknown>[] = [];
    const queue = [
      events([[{ type: "thinking", thinking: [] }], '{"name":', '"Paris"}'], "stop"),
      events(['{"name":'], "length"),
    ];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(queue.shift()!, { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const provider = createProvider(
      {
        kind: "openai",
        baseUrl: "https://api.mistral.ai/v1",
        model: "mistral-large-latest",
        apiKey: "k",
      },
      { fetch: fetchImpl },
    );
    const schema = z.object({ name: z.string() });
    const request = { system: "S", messages: [], schema, name: "city", stream: true };
    expect(await provider.json(request)).toEqual({ name: "Paris" });
    expect(bodies[0]!.stream).toBe(true);
    await expect(provider.json(request)).rejects.toMatchObject({ kind: "invalid_output" });
    expect(bodies).toHaveLength(2);
  });
});

describe("JSON extraction", () => {
  it("reads raw JSON, surrounded by text or in a code block", () => {
    expect(extractJson('{"a": 1}')).toEqual({ a: 1 });
    expect(extractJson('Here: {"a": {"b": "}"}} end')).toEqual({ a: { b: "}" } });
    expect(extractJson('```json\n{"a": [1, 2]}\n```')).toEqual({ a: [1, 2] });
    expect(() => extractJson("nothing")).toThrow();
  });
});

describe("local AI for private content", () => {
  const remote = createProvider({ kind: "openai", model: "m" });
  const local = createProvider({ kind: "ollama", model: "m" });

  it("blocks a private task without a local provider", () => {
    expect(() => selectProvider({ main: remote, localOnlyForPrivate: true }, true)).toThrow(
      ProviderError,
    );
    try {
      selectProvider({ main: remote, localOnlyForPrivate: true }, true);
    } catch (e) {
      expect((e as ProviderError).kind).toBe("privacy");
    }
  });

  it("uses the local provider for private content and the main one for public content", () => {
    const selection = { main: remote, local, localOnlyForPrivate: true };
    expect(selectProvider(selection, true).provider).toBe(local);
    expect(selectProvider(selection, false).provider).toBe(remote);
  });

  it("reports private content sent to a remote provider", () => {
    expect(
      selectProvider({ main: remote, localOnlyForPrivate: false }, true).sendsPrivateToRemote,
    ).toBe(true);
    expect(
      selectProvider({ main: remote, localOnlyForPrivate: false }, false).sendsPrivateToRemote,
    ).toBe(false);
    expect(() => selectProvider({ localOnlyForPrivate: false }, false)).toThrow(/No AI provider/);
  });
});

describe("the models of a repository", () => {
  const answered = (value: unknown): Response =>
    new Response(
      sse([
        {
          data: {
            choices: [{ delta: { content: JSON.stringify({ value }) }, finish_reason: "stop" }],
          },
        },
        { data: "[DONE]" },
      ]),
    );
  const outline = {
    title: "Moon",
    description: "The moon turns around the earth.",
    children: [
      { title: "Orbit", description: "It turns around the earth in a month.", children: [] },
    ],
  };
  const text = "The moon turns around the earth in a month.";
  const files = {
    "library/index.md": file({ id: "library", type: "library" }),
    "library/moon/index.md": file({ id: "moon", type: "reference", title: "Moon" }, text),
    "library/talk/index.md": file({ id: "talk", type: "recording", title: "Talk", file: "t.mp3" }),
    "library/talk/t.mp3": "MP3",
  };

  it("can be those of an API compatible with the one of OpenAI", async () => {
    const { fetch, calls } = mockFetch([
      answered(outline),
      Response.json({ data: [{ index: 0, embedding: [1, 0] }] }),
      Response.json({ data: [{ index: 0, embedding: [1, 0] }] }),
    ]);
    const provider = (model: string) =>
      createProvider({ kind: "openai", baseUrl: MISTRAL, model }, { fetch });
    const { repository } = await open(files, {
      ai: aiOf(provider("small")),
      embedder: embedderOf(provider("embed")),
    });
    const moon = repository.get("moon") as Reference;
    expect((await moon.make_tree_index()).map((s) => s.title)).toEqual(["Orbit"]);
    // The value is in an object, and the definitions it refers to stay at the root.
    const { json_schema } = calls[0]!.body.response_format as {
      json_schema: { schema: Record<string, unknown> };
    };
    const { schema } = json_schema;
    expect(schema).toMatchObject({ type: "object", required: ["value"] });
    expect(schema.$defs).toMatchObject({
      value: { properties: { children: { items: { $ref: "#/$defs/value" } } } },
    });
    // No system prompt of its own, only what the format needs.
    const messages = calls[0]!.body.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[1]!.content).toContain(text);

    await repository.embed({ scope: { tree: () => [moon] } });
    expect(await moon.embedding_status()).toBe("current");
    const found = await repository.search("moon", { kinds: ["meaning"] });
    expect(found.map((r) => r.node.id)).toEqual(["moon"]);
  });

  it("can be Claude", async () => {
    const { fetch, calls } = mockFetch([message(JSON.stringify({ value: "The moon" }))]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "k" }, { fetch });
    const { repository } = await open(files, { ai: aiOf(provider, { effort: "low" }) });
    expect(await repository.get("moon")!.infer_title()).toBe("The moon");
    expect(calls[0]!.body).not.toHaveProperty("system");
    expect(calls[0]!.body.output_config).toMatchObject({ effort: "low" });
  });

  it("can write a tree, and say that it was cut off", async () => {
    const { fetch, calls } = mockFetch([
      message(JSON.stringify({ value: outline })),
      message('{"value": {"title": "Mo', "max_tokens"),
    ]);
    const provider = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "k" }, { fetch });
    const { repository } = await open(files, { ai: aiOf(provider) });
    const moon = repository.get("moon") as Reference;
    expect((await moon.make_tree_index()).map((s) => s.title)).toEqual(["Orbit"]);
    const { format } = calls[0]!.body.output_config as { format: { schema: unknown } };
    expect(format.schema).toMatchObject({
      properties: { value: { $ref: "#/$defs/value" } },
      $defs: { value: { properties: { children: { items: { $ref: "#/$defs/value" } } } } },
    });
    await expect(moon.make_tree_index()).rejects.toMatchObject({ reason: "format" });
  });

  it("transcribe the recordings", async () => {
    const { repository } = await open(files, {
      transcriber: transcriberOf(
        createProvider(
          { kind: "ollama", model: "whisper" },
          {
            fetch: (async () => Response.json({ text: "What is said." })) as typeof fetch,
          },
        ),
      ),
    });
    const talk = repository.get("talk") as Recording;
    expect(await talk.build_transcription()).toBe("What is said.");
  });

  it("say what they cannot do, and why they failed", async () => {
    const claude = createProvider({ kind: "anthropic", model: CLAUDE, apiKey: "k" });
    expect(() => embedderOf(claude)).toThrow(/does not compute embeddings/);
    expect(() => transcriberOf(claude)).toThrow(/does not transcribe recordings/);
    expect(() => createProvider({ kind: "openai", model: "" })).toThrow(/Missing model name/);

    const cut = sse([
      { data: { choices: [{ delta: { content: "{" }, finish_reason: "length" }] } },
    ]);
    const { fetch } = mockFetch([new Response(cut), new Response("no", { status: 401 })]);
    const { repository } = await open(files, {
      ai: aiOf(createProvider({ kind: "openai", model: "m" }, { fetch })),
    });
    const moon = repository.get("moon")!;
    const failure = (): Promise<unknown> => moon.infer_title().catch((error: unknown) => error);
    // A cut answer is a matter of format: a long text is then read in smaller parts.
    expect(await failure()).toMatchObject({ reason: "format" });
    const refused = (await failure()) as AiError;
    expect(refused.message).toContain("refuses the API key");
    // A provider explains its own errors: they are not wrapped in another one.
    expect(refused).toMatchObject({ kind: "auth", status: 401, reason: "failed" });
  });

  it("can be stopped by the user", async () => {
    const stopped = new AbortController();
    stopped.abort();
    const provider = createProvider({ kind: "ollama", model: "m" });
    const error = await aiOf(provider)
      .generate({ prompt: "?", schema: {}, signal: stopped.signal })
      .catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(isAbortError(new AiError("It did not answer.", { cause: error }))).toBe(true);
    expect(isAbortError(new ProviderError("network", "No network."))).toBe(false);
  });
});

it("knows the servers of the local network", () => {
  const local = ["http://localhost:11434/v1", "http://192.168.1.4/v1", "http://studio.local/v1"];
  expect(local.every(isLocalUrl)).toBe(true);
  expect(["https://api.mistral.ai/v1", "nothing"].some(isLocalUrl)).toBe(false);
});
