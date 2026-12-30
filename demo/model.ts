/**
 * Stands for a model in the demo: no AI, and no request. It answers by quoting the first note that
 * was found, word by word, to show how an answer appears.
 */
import type { AiProvider } from "@openeugenia/mood";

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const quotes: AiProvider = {
  model: "demo",
  async generate({ prompt }) {
    // The search by reading the tree: nothing more than what the keywords found.
    if (prompt.includes('"open"') || prompt.includes("can be opened"))
      return { keep: [], open: [] };
    throw new Error("the demo has no AI, and only imitates the answers to messages.");
  },
  async *stream({ prompt }) {
    const note = /<notes>\n\[1\] .*\n([\s\S]*?)(?:\n\n\[2\] |\n<\/notes>)/.exec(prompt)?.[1];
    const words = note
      ? `This demo has no AI, and quotes the first note that was found [1]:\n\n${note.replace(/^/gm, "> ")}`
      : "This demo has no AI, and found no note about this.";
    for (const word of words.split(/(?<=\s)/)) {
      await pause(15);
      yield word;
    }
  },
};
