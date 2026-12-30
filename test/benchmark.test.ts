import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  benchmarkReport,
  factsIn,
  runBenchmark,
  type BenchmarkQuestion,
} from "../src/benchmark.ts";
import { Repository } from "@openeugenia/mood";
import { classes, corpus } from "../benchmark/corpus.ts";
import { fake } from "./helpers.ts";

const questions = parse(
  await readFile(new URL("../benchmark/questions.yaml", import.meta.url), "utf8"),
) as BenchmarkQuestion[];

describe("the benchmark", () => {
  it("has a valid corpus, whose nodes contain the facts that are asked", async () => {
    const repository = await Repository.open(await corpus(), { classes });
    expect(repository.validate()).toEqual([]);
    for (const { question, kind, nodes, facts } of questions) {
      if (kind === "another language") continue;
      const texts = nodes.map((title) => repository.tree().find((n) => n.title === title)!);
      const text = texts.map((n) => `${n.title}\n${n.content}`).join("\n");
      expect([question, factsIn(text, facts)]).toEqual([question, 1]);
    }
  });

  it("measures what a search finds, without any model", async () => {
    const results = await runBenchmark(await corpus(), questions, { classes });
    expect(results).toHaveLength(questions.length);
    expect(results.every((r) => r.requests === 0 && r.correct === undefined)).toBe(true);
    const exact = results.filter((r) => r.question.kind === "exact words");
    expect(exact.every((r) => r.found === 1)).toBe(true);
    expect(benchmarkReport(results)).toMatch(/^\| Search .*\n\| --- .*\n\| keywords \| \d+% /);
  });

  it("measures the answers, what is read, and the failures", async () => {
    const about = (word: string) => questions.find((q) => q.question.includes(word))!;
    const height = about("Keld");
    const population = about("population");
    const ai = fake(({ prompt }) => {
      if (!prompt.includes("<notes>")) throw new Error("no credit left");
      return prompt.includes("population") ? "Nobody knows." : "It is 1,412 metres high [1].";
    });
    const results = await runBenchmark(await corpus(), [height, population], { classes, ai });
    expect(results.map((r) => [r.searches.join("+"), r.correct, r.requests])).toEqual([
      ["keywords", 1, 1],
      ["keywords", 1, 1],
      ["tree", undefined, 1],
      ["tree", undefined, 1],
      ["keywords+tree", undefined, 1],
      ["keywords+tree", undefined, 1],
    ]);
    expect(results[0]!.read.search).toBe(0);
    // (The questions are asked in parallel: only what was read for this one counts.)
    const asked = ai.asked.find(
      (r) => r.prompt.includes("<notes>") && r.prompt.includes("How high"),
    );
    expect(results[0]!.read.answer).toBe(asked!.prompt.length);
    expect(results[2]!.error).toContain("no credit left");
    const report = benchmarkReport(results);
    expect(report).toMatch(/\| keywords \| 100% \| 1\.00 \| 100% \| \d+ \| 1\.0 \| 0 \|/);
    expect(report).toContain("| tree | – | – | – | – | – | 2 |");
  });

  it("recognizes a fact however it is written", () => {
    expect(
      factsIn("It ended in **1391**, on 21 December.", ["1391", ["December 21", "21 december"]]),
    ).toBe(1);
    expect(factsIn("In 13915.", ["1391"])).toBe(0);
    expect(factsIn("Un centimètre.", ["centimetre", "wall"])).toBe(0.5);
  });
});
