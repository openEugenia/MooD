/** Words of a text, to compare texts without their case, accents and punctuation. */

/** Frequent words that say nothing about a subject (English, French), without their accents. */
export const STOP_WORDS: ReadonlySet<string> = new Set(
  (
    "a an and any are as at be but by can did do for had has he her his how i if in is it its me my " +
    "no not of on or our she so the to too us was we who why you " +
    "about also although among because been before being between both cannot could does doing " +
    "during each either even every from have having here into itself many might more most much " +
    "must never only other over same should since some such than that their them then there " +
    "these they this those through under until upon very were what when where whether which " +
    "while whom whose with within without would your " +
    "au aux ce ces de des du elle en est et eux il ils je la le les ma mes mon ne nos on ou par " +
    "pas que qui sa se ses si son sur ta tes tu un une vos y " +
    "alors aussi autre avec avoir avant cela celle celui cette comme dans depuis donc elle elles " +
    "entre etre fait font leur leurs mais meme moins nous pour quand quel quelle sans selon " +
    "sont sous tous tout toute toutes tres vers votre"
  ).split(" "),
);

const SCRIPTS = ["Han", "Hiragana", "Katakana", "Thai", "Lao", "Khmer", "Myanmar"];
const UNSPACED_CLASS = `[${SCRIPTS.map((script) => `\\p{Script=${script}}`).join("")}]`;
const UNSPACED_RUNS = new RegExp(`${UNSPACED_CLASS}+`, "gu");
const UNSPACED = new RegExp(UNSPACED_CLASS, "u");

/** True for a word of a script written without spaces: a pair of letters, see `words`. */
export const isUnspaced = (word: string): boolean => UNSPACED.test(word);

export const withoutAccents = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}+/gu, "");

/** The words of a text. In a script written without spaces, every pair of letters is one. */
export function words(text: string): string[] {
  const plain = withoutAccents(text).toLowerCase();
  const pairs = (plain.match(UNSPACED_RUNS) ?? []).flatMap((run) => {
    const letters = [...run];
    return letters.length === 1 ? letters : letters.slice(1).map((c, i) => letters[i]! + c);
  });
  return [...(plain.replace(UNSPACED_RUNS, " ").match(/[\p{L}\p{N}]+/gu) ?? []), ...pairs];
}

/** Words that carry meaning, reduced to their first five letters. */
function stems(text: string): string[] {
  return words(text)
    .filter((w) => isUnspaced(w) || (/^\p{L}{4}/u.test(w) && !STOP_WORDS.has(w)))
    .map((w) => w.slice(0, 5));
}

/**
 * Tells how much a source backs a text: the share of its words that are in the source, from 0 to 1.
 * What was drawn from the source reuses its words; what a model recalls shares few of them.
 */
export function backedBy(source: string): (text: string) => number {
  const known = new Set(stems(source));
  return (text) => {
    const own = stems(text);
    return own.length === 0 ? 1 : own.filter((stem) => known.has(stem)).length / own.length;
  };
}
