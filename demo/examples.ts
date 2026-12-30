/** The repositories of `examples/`, kept in memory: nothing is written to disk. */
import { memoryStore, type NodeClass } from "@openeugenia/mood";
import { Author } from "../examples/author/classes.ts";
import { classes } from "../examples/eugenia/classes.ts";

const files = import.meta.glob<string>("../examples/*/repository/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The classes of each example. */
export const examples: Record<string, readonly NodeClass[]> = {
  eugenia: classes,
  author: [Author],
};

/** The repository that the example “author” stands for. */
export const JANE = "https://github.com/jane-doe/site";

export function storeOf(example: string): ReturnType<typeof memoryStore> {
  const folder = `../examples/${example}/repository/`;
  const own = Object.entries(files).filter(([path]) => path.startsWith(folder));
  return memoryStore(
    Object.fromEntries(own.map(([path, text]) => [path.slice(folder.length), text])),
  );
}
