/** The interface on the repositories of `examples/`. */
import { Repository } from "@openeugenia/mood";
import { MoodGraph } from "@openeugenia/mood/react";
import "@openeugenia/mood/react/graph.css";
import { createRoot } from "react-dom/client";
import { app } from "./app.tsx";
import { examples, JANE, storeOf } from "./examples.ts";
import { quotes } from "./model.ts";

const params = new URLSearchParams(location.search);
const name = params.get("example") ?? "eugenia";

const store = storeOf(name);
const repository = await Repository.open(store, { classes: examples[name] ?? [], ai: quotes });
if (params.has("import")) {
  const site = { repo: JANE, store: storeOf("author") };
  const parent = repository.at("library")!;
  await repository.import(site, "library/article-on-lilith", { parent });
  await repository.save();
}

const others = Object.keys(examples).filter((example) => example !== name);
createRoot(document.body).render(
  <MoodGraph
    repository={repository}
    name={name}
    home={repository.at("wiki")}
    editable={!params.has("read")}
    {...(params.has("app") ? app(repository, store) : {})}
    menu={[
      ...others.map((example) => (
        <a key={example} href={`?example=${example}`}>
          Open the example “{example}”
        </a>
      )),
      name === "eugenia" && !params.has("import") && (
        <a key="import" href="?import">
          Import the article of the example “author”
        </a>
      ),
    ]}
  />,
);
