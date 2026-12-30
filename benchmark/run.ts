/** Runs the benchmark and prints its report: see “Benchmark” in the README. */
import { readFile, writeFile } from "node:fs/promises";
import { benchmarkReport, runBenchmark, type BenchmarkQuestion } from "@openeugenia/mood/benchmark";
import type { SearchKind } from "@openeugenia/mood";
import { parse } from "yaml";
import { classes, corpus } from "./corpus.ts";
import { aiProvider, embedder } from "./provider.ts";

const { MOOD_API_URL, MOOD_API_KEY, MOOD_MODEL, MOOD_EMBEDDING_MODEL } = process.env;
/** Combinations to measure, such as `meaning,keywords+tree`, and file for the detailed results. */
const { MOOD_SEARCHES, MOOD_RESULTS } = process.env;
if ((MOOD_MODEL || MOOD_EMBEDDING_MODEL) && !MOOD_API_URL)
  throw new Error("MOOD_API_URL is missing: the address of the API that runs the models.");

const api = { url: MOOD_API_URL ?? "", key: MOOD_API_KEY };
const questions = parse(
  await readFile(new URL("questions.yaml", import.meta.url), "utf8"),
) as BenchmarkQuestion[];

const results = await runBenchmark(await corpus(), questions, {
  classes,
  ...(MOOD_MODEL ? { ai: aiProvider(api, MOOD_MODEL) } : {}),
  ...(MOOD_EMBEDDING_MODEL ? { embedder: embedder(api, MOOD_EMBEDDING_MODEL) } : {}),
  ...(MOOD_SEARCHES
    ? { combinations: MOOD_SEARCHES.split(",").map((names) => names.split("+") as SearchKind[]) }
    : {}),
  onResult: (result, { done, total }) => {
    const { error, searches, question } = result;
    if (error) console.error(`${searches.join(" + ")} | ${question.question} | ${error}`);
    if (process.stderr.isTTY) process.stderr.write(`\r${done}/${total} `);
  },
});
if (process.stderr.isTTY) process.stderr.write("\r");
if (MOOD_RESULTS) await writeFile(MOOD_RESULTS, `${JSON.stringify(results, null, 2)}\n`);

console.log(`Model: ${MOOD_MODEL ?? "none"}. Embeddings: ${MOOD_EMBEDDING_MODEL ?? "none"}.\n`);
console.log(benchmarkReport(results));
