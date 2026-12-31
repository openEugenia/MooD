/** Colors for the code of the page: just enough for TypeScript, and for the files of a repository. */
export const escape = (text: string): string =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The first group that matches gives its name to the piece of text. */
function paint(text: string, pattern: RegExp): string {
  let html = "";
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const [kind] = Object.entries(match.groups!).find(([, value]) => value !== undefined)!;
    html += escape(text.slice(at, match.index)) + `<i class="${kind}">${escape(match[0])}</i>`;
    at = match.index + match[0].length;
  }
  return html + escape(text.slice(at));
}

const KEYWORDS =
  "async|await|class|const|declare|export|extends|for|from|import|new|of|override|return|static|super|this|type";
const TYPESCRIPT = new RegExp(
  `(?<comment>//.*)|(?<string>"[^"\\n]*"|\`[^\`]*\`)|(?<keyword>\\b(?:${KEYWORDS})\\b)|(?<name>\\b[A-Z]\\w*)`,
  "g",
);
const YAML = /(?<comment>(?<=^|\s)#.*)|(?<keyword>^ *[\w-]+(?=:))|(?<mark>^---$)/gm;
const MARKDOWN =
  /(?<mark>^#+ .*$)|(?<name>\*\*[^*\n]+\*\*)|(?<string>\[[^\]\n]*\]\([^)\n]*\)|\[[^\]\n]*\n?[^\]\n]*\]\([^)\n]*\))/gm;

export const typescript = (text: string): string => paint(text, TYPESCRIPT);

/** The file of a node: its frontmatter, then its body. */
export function node(text: string): string {
  const end = /^---\n[\s\S]*?^---$/m.exec(text)?.[0].length ?? 0;
  return paint(text.slice(0, end), YAML) + paint(text.slice(end), MARKDOWN);
}
