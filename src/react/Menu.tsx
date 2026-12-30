/** The menu: search, what the AI may read, and what concerns the whole repository. */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Found } from "../commands.ts";
import { placeOf, rootClasses } from "../graph/actions.ts";
import { labelOf } from "../graph/style.ts";
import type { Node } from "../node.ts";
import type { SearchKind } from "../search/search.ts";
import { useMood } from "./context.ts";
import { NodeLink } from "./Text.tsx";

const KINDS: Record<SearchKind, string> = {
  keywords: "By keywords",
  meaning: "By meaning",
  tree: "By reading the tree",
};

/** What is done to the whole repository. */
const WORK: Record<string, string> = {
  save: "Save the changes",
  describe: "Write descriptions",
  embed: "Compute embeddings",
};

export function Menu({ children }: { children: ReactNode }) {
  const { repository, revision, editable, reading, setReading, change, add } = useMood();
  const { ai, embedder } = repository;
  const [stale, setStale] = useState<readonly Node[]>([]);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let left = false;
    if (editable && ai)
      repository.staleDescriptions().then(
        (nodes) => !left && setStale(nodes),
        () => undefined,
      );
    return () => void (left = true);
  }, [repository, revision, editable, ai]);

  const available: SearchKind[] = [
    "keywords",
    ...(embedder ? (["meaning"] as const) : []),
    ...(ai ? (["tree"] as const) : []),
  ];
  const kinds = reading.kinds ?? available;
  const toggle = (kind: SearchKind): void => {
    const next = available.filter((k) => (k === kind ? !kinds.includes(k) : kinds.includes(k)));
    if (next.length > 0) setReading({ ...reading, kinds: next });
  };
  const work = (name: string, task: () => Promise<unknown>) => async (): Promise<void> => {
    setBusy(name);
    await change(task, WORK[name]!);
    setBusy("");
  };
  /** The deepest first: the description of a category is made from those of its nodes. */
  const describeAll = async (): Promise<void> => {
    for (const node of stale) await node.describe();
  };

  const problems = repository.validate();
  const unsaved = repository.changes.length;
  return (
    <div className="mood-menu">
      <Search kinds={kinds} />
      {children}
      {(ai || embedder) && (
        <fieldset>
          <legend>What the AI may read</legend>
          {[false, true].map((everything) => (
            <label key={String(everything)}>
              <input
                type="radio"
                name="mood-scope"
                checked={reading.everything === everything}
                onChange={() => setReading({ ...reading, everything })}
              />
              {everything
                ? "The whole repository, private nodes included"
                : "The node being discussed, and what it contains"}
            </label>
          ))}
        </fieldset>
      )}
      {available.length > 1 && (
        <fieldset>
          <legend>How it searches</legend>
          {available.map((kind) => (
            <label key={kind}>
              <input type="checkbox" checked={kinds.includes(kind)} onChange={() => toggle(kind)} />
              {KINDS[kind]}
            </label>
          ))}
        </fieldset>
      )}
      {editable && (
        <section>
          <h3>Repository</h3>
          <div className="mood-buttons">
            {unsaved > 0 && (
              <button type="button" onClick={work("save", async () => undefined)}>
                Save the changes ({unsaved})
              </button>
            )}
            {stale.length > 0 && (
              <button type="button" disabled={busy !== ""} onClick={work("describe", describeAll)}>
                {busy === "describe" ? "Writing…" : `Write ${stale.length} description(s)`}
              </button>
            )}
            {embedder && (
              <button
                type="button"
                disabled={busy !== ""}
                onClick={work("embed", () => repository.embed())}
              >
                {busy === "embed" ? "Computing…" : "Update the search by meaning"}
              </button>
            )}
            <select
              aria-label="Add a node at the root"
              value=""
              onChange={(event) => add(repository.classes.get(event.target.value)!, null)}
            >
              <option value="">Add at the root…</option>
              {rootClasses(repository.classes.values()).map((type) => (
                <option key={type.type} value={type.type}>
                  {labelOf(type)}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}
      {problems.length > 0 && (
        <details>
          <summary>
            {problems.length} problem{problems.length > 1 ? "s" : ""} to fix
          </summary>
          <ul>
            {problems.map((p, i) => {
              const node = repository.at(p.path);
              return (
                <li key={i}>
                  {node ? <NodeLink to={node} /> : p.path}: {p.message}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

/** By keywords while the query is being written; Enter runs the searches that were chosen. */
function Search({ kinds }: { kinds: readonly SearchKind[] }) {
  const { repository, change } = useMood();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<readonly Found[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (query.trim() === "") return setFound(null);
    let left = false;
    void repository.search(query, { kinds: ["keywords"] }).then((results) => {
      if (!left) setFound(results);
    });
    return () => void (left = true);
  }, [repository, query]);

  const search = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (query.trim() === "") return;
    setBusy(true);
    await change(async () => setFound(await repository.search(query, { kinds })), "Search");
    setBusy(false);
  };
  return (
    <form role="search" onSubmit={(event) => void search(event)}>
      <input
        type="search"
        aria-label="Search the whole repository"
        placeholder="Search the whole repository"
        data-autofocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {busy && <p role="status">Searching…</p>}
      {!busy && found && <FoundNodes found={found} />}
    </form>
  );
}

export function FoundNodes({ found }: { found: readonly Found[] }) {
  if (found.length === 0) return <p>Nothing was found.</p>;
  return (
    <ul className="mood-found">
      {found.map(({ node, reason }) => (
        <li key={node.path}>
          <NodeLink to={node} />
          <span className="mood-muted">{placeOf(node)}</span>
          {reason && <span>{reason}</span>}
        </li>
      ))}
    </ul>
  );
}
