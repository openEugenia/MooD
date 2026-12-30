/** Cutting texts: in parts that a model can read, and in paragraphs. */

/** Splits a long text in parts of at most `max` characters, between two paragraphs if possible. */
export function splitText(text: string, max: number): string[] {
  const parts: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const paragraph = text.lastIndexOf("\n\n", end - 2);
      const sentence = text.lastIndexOf(". ", end - 2);
      if (paragraph > start + max / 2) end = paragraph + 2;
      else if (sentence > start + max / 2) end = sentence + 2;
    }
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

/** Cuts a text in two, between two paragraphs or two sentences near its middle if possible. */
export function splitInTwo(text: string): [string, string] {
  const middle = Math.floor(text.length / 2);
  const cuts = ["\n\n", ". "].flatMap((separator) =>
    [text.lastIndexOf(separator, middle), text.indexOf(separator, middle)]
      .filter((at) => at >= 0 && Math.abs(at - middle) < text.length / 4)
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))
      .map((at) => at + 2),
  );
  const cut = cuts[0] ?? middle;
  return [text.slice(0, cut), text.slice(cut)];
}

/** Sentences of a paragraph (at `.`, `!` or `?` followed by a space). */
export function sentences(paragraph: string): string[] {
  return paragraph
    .split(/(?<=[.!?…])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
}

/**
 * Cuts a text in paragraphs of a few sentences (about `size` characters), and keeps its own: the
 * transcription of a long recording often comes as one block.
 */
export function paragraphs(text: string, size = 600): string {
  const out: string[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    let paragraph = "";
    for (const sentence of sentences(block.replace(/\s+/g, " "))) {
      if (paragraph !== "" && paragraph.length + sentence.length + 1 > size) {
        out.push(paragraph);
        paragraph = "";
      }
      paragraph = paragraph === "" ? sentence : `${paragraph} ${sentence}`;
    }
    if (paragraph !== "") out.push(paragraph);
  }
  return out.join("\n\n");
}
