/**
 * The repository of the example “author”, as HTML for the top of the page: its folders, and its
 * files, where each attribute says which class of the diagram it comes from.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { escape, node } from "./highlight.ts";

/** The members of each class of a Mermaid diagram: attributes, and methods with their `()`. */
export function membersOf(diagram: string): Map<string, string[]> {
  const classes = [...diagram.matchAll(/^ *class (\w+)(?: \{([^}]*)\})?$/gm)];
  return new Map(
    classes.map(([, name, body = ""]) => [name!, body.split("\n").flatMap((m) => m.trim() || [])]),
  );
}

interface File {
  path: string;
  text: string;
  /** Its class in the diagram, unless it is not a node. */
  type?: string;
}

function filesOf(folder: string, members: ReadonlyMap<string, string[]>): File[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => {
      const text = readFileSync(join(folder, path), "utf8").trimEnd();
      const written = /^type: (\w+)$/m.exec(text)?.[1];
      const type = [...members.keys()].find((name) => name.toLowerCase() === written);
      return { path: path.replaceAll("\\", "/"), text, ...(type ? { type } : {}) };
    });
}

/** The folders, from the top: the file of a folder comes before the folders it contains. */
function tree(files: readonly File[], folder = "", depth = 0): string {
  const line = (name: string, file?: File): string => {
    const content = file?.type
      ? `<button type="button" data-path="${file.path}" data-class="${file.type}">${name} <span>${file.type}</span></button>`
      : `<span class="folder">${name}${file ? " <span>its summary</span>" : ""}</span>`;
    return `<li style="--depth: ${depth}">${content}</li>\n`;
  };
  const inside = files.filter((file) => file.path.startsWith(folder));
  const own = inside.find((file) => file.path === `${folder}index.md`);
  const folders = new Set(
    inside.flatMap((file) => /^[^/]+\//.exec(file.path.slice(folder.length))?.[0] ?? []),
  );
  return [
    own ? line("index.md", own) : "",
    ...[...folders].sort().map((name) => {
      const at = folder + name;
      const [only, ...others] = files.filter((file) => file.path.startsWith(at));
      return only && others.length === 0
        ? line(only.path.slice(folder.length), only)
        : line(name) + tree(files, at, depth + 1);
    }),
  ].join("");
}

/** The text of a file. The keys that its class adds to those of `Node` are marked. */
function content({ path, text, type }: File, members: ReadonlyMap<string, string[]>): string {
  const lines = node(text).split("\n");
  const end = lines.lastIndexOf(lines[0]!);
  const own = lines.map((line, i) => {
    const key = i < end ? /^<i class="keyword">(\w+)</.exec(line)?.[1] : undefined;
    if (!key || members.get("Node")!.includes(key)) return line;
    if (members.get(type!)!.includes(key)) return `<span class="own">${line}</span>`;
    throw new Error(`The diagram does not have the attribute “${key}” of ${path}.`);
  });
  return `<pre tabindex="0" data-path="${escape(path)}" data-class="${type}"${path === "index.md" ? "" : " hidden"}><code>${own.join("\n")}</code></pre>`;
}

/** Both views of a repository. Its first file is the one that is shown. */
export function repository(folder: string, diagram: string): { tree: string; files: string } {
  const members = membersOf(diagram);
  const files = filesOf(folder, members);
  return {
    tree: `<ul class="tree">\n${tree(files)}</ul>`,
    files: files
      .filter((file) => file.type)
      .map((file) => content(file, members))
      .join("\n"),
  };
}
