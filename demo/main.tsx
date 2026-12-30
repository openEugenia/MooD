/** The interface on the repositories of `examples/`, kept in memory: nothing is written to disk. */
import { memoryStore, Repository, type NodeClass } from "@openeugenia/mood";
import { MoodGraph } from "@openeugenia/mood/react";
import "@openeugenia/mood/react/graph.css";
import { createRoot } from "react-dom/client";
import { Author } from "../examples/author/classes.ts";
import { classes } from "../examples/eugenia/classes.ts";
import { app } from "./app.tsx";
import { quotes } from "./model.ts";

const files = import.meta.glob<string>("../examples/*/repository/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const examples: Record<string, readonly NodeClass[]> = { eugenia: classes, author: [Author] };
const params = new URLSearchParams(location.search);
const name = params.get("example") ?? "eugenia";
const folder = `../examples/${name}/repository/`;
const own = Object.entries(files).filter(([path]) => path.startsWith(folder));

const store = memoryStore(
  Object.fromEntries(own.map(([path, text]) => [path.slice(folder.length), text])),
);
const repository = await Repository.open(store, { classes: examples[name] ?? [], ai: quotes });

const others = Object.keys(examples).filter((example) => example !== name);
createRoot(document.body).render(
  <MoodGraph
    repository={repository}
    name={name}
    home={repository.at("wiki")}
    editable={!params.has("read")}
    {...(params.has("app") ? app(repository, store) : {})}
    menu={others.map((example) => (
      <a key={example} href={`?example=${example}`}>
        Open the example “{example}”
      </a>
    ))}
  />,
);
