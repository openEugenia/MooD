/** Turns `corpus.md` into a repository: each heading is a node, contained in the one above it. */
import { readFile } from "node:fs/promises";
import { Library, memoryStore, Reference, Repository, Section, type Node } from "@openeugenia/mood";
import { Category, classes, Knowledge } from "../examples/eugenia/classes.ts";

export { classes };

export async function corpus(): Promise<ReturnType<typeof memoryStore>> {
  const markdown = await readFile(new URL("corpus.md", import.meta.url), "utf8");
  const parts = markdown.split(/^(?=#+ )/m).map((part) => {
    const [heading = "", ...text] = part.split("\n");
    const [, marks = "", title = ""] = /^(#+) (.*)$/.exec(heading) ?? [];
    return { depth: marks.length, title, content: text.join("\n").trim() };
  });
  const store = memoryStore();
  const repository = await Repository.open(store, { classes });
  /** The nodes that lead to the current one, by depth. */
  const branch: Node[] = [];
  parts.forEach(({ depth, title, content }, i) => {
    const parent = branch[depth - 2];
    branch.length = depth - 1;
    const hasChildren = (parts[i + 1]?.depth ?? 0) > depth;
    const options = { content };
    if (title === "Library") branch.push(repository.add(Library, { title }, options));
    else if (parent instanceof Library) branch.push(parent.add(Reference, { title }, options));
    else if (parent instanceof Reference) branch.push(parent.add(Section, { title }, options));
    else if (parent)
      branch.push(parent.add(hasChildren ? Category : Knowledge, { title }, options));
    else branch.push(repository.add(Category, { title }, options));
  });
  await repository.save();
  return store;
}
