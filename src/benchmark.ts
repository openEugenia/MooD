/**
 * Compares the searches, alone and together, on the same questions: `@openeugenia/mood/benchmark`.
 * For each one: does it find the right nodes, does it lead to a right answer, and how much text
 * did the models have to read?
 */
import type { AiProvider, Embedder } from "./ai.ts";
import type { Node } from "./node.ts";
import { Repository, type RepositoryOptions } from "./repository.ts";
import { answer, citedNotes } from "./search/answer.ts";
import type { SearchKind } from "./search/search.ts";
import { memoryStore, type FileStore } from "./store.ts";
import { words } from "./text/words.ts";

export interface BenchmarkQuestion {
  question: string;
  /** Sort of question, since each search has its strengths: “other words”, “broad”… */
  kind: string;
  /** Identifiers or titles of the nodes that hold the answer. None: no node holds it. */
  nodes: readonly string[];
  /** What a right answer contains. A list gives several ways to write the same thing. */
  facts: readonly (string | readonly string[])[];
}

export interface BenchmarkResult {
  question: BenchmarkQuestion;
  /** The searches that were run together. */
  searches: readonly SearchKind[];
  /** Share of the right nodes among the results (absent if no node holds the answer). */
  found?: number;
  /** 1 if the first result is a right one, 1/2 if it is the second… 0 if there is none. */
  rank?: number;
  /**
   * Share of the facts in the answer. If no node holds it: 1 for an answer that relies on no node,
   * 0 for an invented one. Absent without a model, which is needed to answer.
   */
  correct?: number;
  answer?: string;
  /** Characters read by the models, for the search and for the answer. */
  read: { search: number; answer: number };
  requests: number;
  /** The request that failed: this question is left out of the averages. */
  error?: string;
}

export interface BenchmarkOptions extends Pick<RepositoryOptions, "classes" | "ai" | "embedder"> {
  /** Searches to run together. By default, every combination whose models are given. */
  combinations?: readonly (readonly SearchKind[])[];
  /** Number of results that are kept, and read to answer (default: 5). */
  limit?: number;
  /** Number of questions asked at the same time (default: 4). */
  concurrency?: number;
  onResult?: (result: BenchmarkResult, progress: { done: number; total: number }) => void;
}

const COMBINATIONS: readonly (readonly SearchKind[])[] = [
  ["keywords"],
  ["meaning"],
  ["tree"],
  ["keywords", "meaning"],
  ["keywords", "tree"],
  ["meaning", "tree"],
  ["keywords", "meaning", "tree"],
];

/** Nothing is written in the store: the embeddings that are missing are computed in a copy. */
export async function runBenchmark(
  store: FileStore,
  questions: readonly BenchmarkQuestion[],
  options: BenchmarkOptions,
): Promise<BenchmarkResult[]> {
  const { classes = [], ai, embedder, limit = 5, concurrency = 4, onResult } = options;
  const copy = await copyOf(store);
  const first = await Repository.open(copy, { classes, ...(embedder ? { embedder } : {}) });
  if (embedder) await first.embed();
  await first.save();
  const expected = new Map(questions.map((q) => [q, q.nodes.map((n) => nodeOf(first, n).id)]));

  const isAvailable = (kind: SearchKind): boolean =>
    kind === "keywords" || Boolean(kind === "meaning" ? embedder : ai);
  const combinations =
    options.combinations ?? COMBINATIONS.filter((searches) => searches.every(isAvailable));
  const tasks = combinations.flatMap((searches) =>
    questions.map((question) => ({ searches, question })),
  );
  const results = new Array<BenchmarkResult>(tasks.length);
  let next = 0;
  let done = 0;
  // Each worker has its own repository, whose models count what they read for its question.
  const worker = async (): Promise<void> => {
    const meter: Meter = { read: 0, requests: 0 };
    const models = metered({ ai, embedder }, meter);
    const repository = await Repository.open(copy, { classes, ...models });
    while (next < tasks.length) {
      const i = next++;
      const { searches, question } = tasks[i]!;
      const right = expected.get(question)!;
      const result = await measure(repository, meter, question, searches, right, limit);
      results[i] = result;
      onResult?.(result, { done: ++done, total: tasks.length });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return results;
}

/** The files that a search reads. */
async function copyOf(store: FileStore): Promise<FileStore> {
  const paths = (await store.list()).filter((path) => /(\.md|\/_embedding\.json)$/i.test(path));
  const files = await Promise.all(paths.map(async (path) => [path, await store.read(path)]));
  return memoryStore(Object.fromEntries(files) as Record<string, string>);
}

interface Meter {
  read: number;
  requests: number;
}

async function measure(
  repository: Repository,
  meter: Meter,
  question: BenchmarkQuestion,
  searches: readonly SearchKind[],
  right: readonly string[],
  limit: number,
): Promise<BenchmarkResult> {
  meter.read = 0;
  meter.requests = 0;
  const read = { search: 0, answer: 0 };
  const result: BenchmarkResult = { question, searches, read, requests: 0 };
  try {
    const found = await repository.search(question.question, { kinds: searches, limit });
    const nodes = found.map((r) => r.node);
    read.search = meter.read;
    if (right.length > 0) {
      result.found = right.filter((id) => nodes.some((n) => n.id === id)).length / right.length;
      const first = nodes.findIndex((node) => right.includes(node.id));
      result.rank = first < 0 ? 0 : 1 / (first + 1);
    }
    if (repository.ai) {
      const conversation = [{ author: "user", text: question.question }];
      const said = await answer(repository.ai, conversation, nodes);
      result.answer = said.text;
      result.correct =
        right.length > 0
          ? factsIn(said.text, question.facts)
          : Number(citedNotes(said).length === 0);
      read.answer = meter.read - read.search;
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
  result.requests = meter.requests;
  return result;
}

/** The same models, with a count of what they read. */
function metered(
  { ai, embedder }: { ai: AiProvider | undefined; embedder: Embedder | undefined },
  meter: Meter,
): Pick<RepositoryOptions, "ai" | "embedder"> {
  const count = (text: string): void => {
    meter.read += text.length;
    meter.requests++;
  };
  const generate: AiProvider["generate"] = (request) => {
    count(request.prompt);
    return ai!.generate(request);
  };
  const embed: Embedder["embed"] = (texts) => {
    count(texts.join(""));
    return embedder!.embed(texts);
  };
  return {
    ...(ai ? { ai: { model: ai.model, generate } } : {}),
    ...(embedder ? { embedder: { model: embedder.model, embed } } : {}),
  };
}

function nodeOf(repository: Repository, name: string): Node {
  const byId = repository.get(name);
  const nodes = byId ? [byId] : repository.tree().filter((node) => node.title === name);
  if (nodes.length !== 1)
    throw new Error(`${nodes.length} nodes are called “${name}”: the benchmark needs exactly one.`);
  return nodes[0]!;
}

/** Share of the facts that a text contains, whatever the case, accents and punctuation. */
export function factsIn(text: string, facts: BenchmarkQuestion["facts"]): number {
  if (facts.length === 0) return 1;
  const plain = (t: string): string => ` ${words(t).join(" ")} `;
  const said = plain(text);
  const isSaid = (fact: string | readonly string[]): boolean =>
    [fact].flat().some((way) => said.includes(plain(way)));
  return facts.filter(isSaid).length / facts.length;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const average = (values: readonly (number | undefined)[]): number | undefined => {
  const known = values.filter((v) => v !== undefined);
  return known.length > 0 ? known.reduce((sum, v) => sum + v, 0) / known.length : undefined;
};
const percent = (value: number | undefined): string =>
  value === undefined ? "–" : `${Math.round(value * 100)}%`;
const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;

/** Two tables in Markdown: the searches, then the sorts of questions. */
export function benchmarkReport(results: readonly BenchmarkResult[]): string {
  const groups = new Map<string, BenchmarkResult[]>();
  for (const result of results) {
    const name = result.searches.join(" + ");
    groups.set(name, [...(groups.get(name) ?? []), result]);
  }
  const answered = results.some((r) => r.correct !== undefined);
  const quality = answered ? ("correct" as const) : ("found" as const);
  const kinds = [...new Set(results.map((r) => r.question.kind))].filter((kind) =>
    results.some((r) => r.question.kind === kind && r[quality] !== undefined),
  );
  const total = [
    row(["Search", "Nodes found", "Rank", "Right answers", "Tokens read", "Requests", "Failures"]),
    row(["---", "--:", "--:", "--:", "--:", "--:", "--:"]),
  ];
  const detail = [row(["Search", ...kinds]), row(["---", ...kinds.map(() => "--:")])];
  for (const [name, all] of groups) {
    const done = all.filter((r) => r.error === undefined);
    const read = average(done.map((r) => r.read.search + r.read.answer));
    total.push(
      row([
        name,
        percent(average(done.map((r) => r.found))),
        average(done.map((r) => r.rank))?.toFixed(2) ?? "–",
        percent(average(done.map((r) => r.correct))),
        // About four characters for a token.
        read === undefined ? "–" : String(Math.round(read / 4)),
        average(done.map((r) => r.requests))?.toFixed(1) ?? "–",
        String(all.length - done.length),
      ]),
    );
    const ofKind = (kind: string) =>
      done.filter((r) => r.question.kind === kind).map((r) => r[quality]);
    detail.push(row([name, ...kinds.map((kind) => percent(average(ofKind(kind))))]));
  }
  const title = answered ? "Right answers" : "Nodes found";
  return [...total, "", `${title}, by sort of question:`, "", ...detail].join("\n");
}
