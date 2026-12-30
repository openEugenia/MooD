/** Search by keywords: the words of the query, looked up in the text of the nodes (BM25). */
import type { Node } from "../node.ts";
import { markdownToText } from "../text/markdown.ts";
import { STOP_WORDS, words } from "../text/words.ts";

interface Indexed {
  markdown: string;
  text: string;
  /** Number of times each word is in the text. Those of the title count more. */
  counts: ReadonlyMap<string, number>;
  length: number;
}

const TITLE_WEIGHT = 3;
/** Weight of a word that only starts like the one of the query: `demons` for `demon`. */
const CLOSE_WEIGHT = 0.6;
/** Usual constants of BM25: effect of repeated words, and of the length of the text. */
const K1 = 1.2;
const B = 0.75;

const cache = new WeakMap<Node, Indexed>();

/** Text of a node, prepared once as long as it does not change. */
export function indexed(node: Node): Indexed {
  const markdown = node.searched_text();
  const known = cache.get(node);
  if (known?.markdown === markdown) return known;
  const text = markdownToText(markdown);
  const counts = new Map<string, number>();
  const count = (word: string, weight: number): void =>
    void counts.set(word, (counts.get(word) ?? 0) + weight);
  const all = words(text);
  for (const word of all) count(word, 1);
  for (const word of words(node.attributes.title ?? "")) count(word, TITLE_WEIGHT - 1);
  const entry = { markdown, text, counts, length: all.length };
  cache.set(node, entry);
  return entry;
}

/** The nodes that contain words of the query, the most relevant first. */
export function searchByKeywords(query: string, nodes: readonly Node[]): Node[] {
  const all = [...new Set(words(query))];
  const useful = all.filter((word) => !STOP_WORDS.has(word));
  const terms = useful.length > 0 ? useful : all;
  const entries = nodes.map((node) => ({ node, ...indexed(node), score: 0 }));
  const average = entries.reduce((sum, e) => sum + e.length, 0) / entries.length || 1;
  for (const term of terms) {
    const found = entries.flatMap((entry) => {
      const count = countOf(term, entry.counts);
      return count > 0 ? [{ entry, count }] : [];
    });
    // A word that few nodes contain says more than a common one.
    const rarity = Math.log(1 + (entries.length - found.length + 0.5) / (found.length + 0.5));
    for (const { entry, count } of found) {
      const norm = K1 * (1 - B + (B * entry.length) / average);
      entry.score += (rarity * count * (K1 + 1)) / (count + norm);
    }
  }
  return entries
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((e) => e.node);
}

function countOf(term: string, counts: ReadonlyMap<string, number>): number {
  let total = counts.get(term) ?? 0;
  if (term.length < 4) return total;
  for (const [word, count] of counts)
    if (word !== term && isClose(term, word)) total += count * CLOSE_WEIGHT;
  return total;
}

/** `demon` finds what starts with it, and `demons` finds `demon`. */
function isClose(term: string, word: string): boolean {
  if (word.length < 4) return false;
  return word.startsWith(term) || (term.length - word.length <= 2 && term.startsWith(word));
}
