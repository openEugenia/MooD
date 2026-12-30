/** The interface of MooD beside the file of its active card. Changing one changes the other. */
import { Repository, type FileStore, type Node } from "@openeugenia/mood";
import { Graph, MoodGraph } from "@openeugenia/mood/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { examples, JANE, storeOf } from "../demo/examples.ts";
import { quotes } from "../demo/model.ts";
import { node as colors } from "./highlight.ts";

interface DemoProps {
  repository: Repository;
  store: FileStore;
}

export async function openDemo(): Promise<DemoProps> {
  const store = storeOf("eugenia");
  const classes = Object.values(examples).flat();
  return { store, repository: await Repository.open(store, { classes, ai: quotes }) };
}

const LILITH = "wiki/religion-and-beliefs/lilith";

/** Nodes of different classes, to start from. */
const STARTS = [
  { label: "Knowledge item", path: LILITH },
  { label: "Category", path: "wiki/religion-and-beliefs" },
  { label: "Flashcard", path: `${LILITH}/what-is-the-name-of-the-female` },
  { label: "Reference", path: "library/wikipedia-black-moon-lilith" },
  { label: "Discussion", path: "discussions/lilith-and-the-black-moon" },
];

export function Demo({ repository, store }: DemoProps) {
  useRevision(repository);
  const graph = new Graph(repository);
  const addressAt = (path: string): string => graph.addressOf(repository.at(path)!);
  const [address, setAddress] = useState(() => addressAt(LILITH));
  // (The same function on every change: the graph is told of its address when it is another one.)
  const navigate = useCallback((to: string) => setAddress(to), []);
  const node = graph.branch(address)?.at(-1)?.node;
  const [typed, setTyped] = useState<Typed | null>(null);
  // The card of the file that is being typed stays the active one, even while its text is broken
  // and it has no identifier.
  useEffect(() => {
    if (typed && node?.path !== typed.node && repository.at(typed.node))
      setAddress(addressAt(typed.node));
  });

  const importJane = async (): Promise<void> => {
    const jane = { repo: JANE, store: storeOf("author") };
    const { node } = await repository.import(jane, "index.md", { folder: "authors" });
    await repository.save();
    setAddress(new Graph(repository).addressOf(node));
  };

  // The wheel scrolls the page, as everywhere else. With Ctrl, or a pinch, it zooms the graph.
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = canvas.current!;
    const leave = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    element.addEventListener("wheel", leave, { capture: true });
    return () => element.removeEventListener("wheel", leave, { capture: true });
  }, []);

  return (
    <>
      <div className="starts" role="group" aria-label="Nodes of the example">
        {STARTS.filter(({ path }) => repository.at(path)).map(({ label, path }) => (
          <button
            key={path}
            type="button"
            aria-pressed={node === repository.at(path)}
            onClick={() => setAddress(addressAt(path))}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={node?.path === "authors/jane-doe"}
          onClick={() => void importJane()}
        >
          Import an author
        </button>
      </div>
      <div className="demo__screen">
        <div className="demo__graph" ref={canvas}>
          <MoodGraph
            repository={repository}
            name="Example repository"
            autoFocus={false}
            address={address}
            onNavigate={navigate}
          />
        </div>
        <File {...{ repository, store, node, typed, setTyped }} />
      </div>
    </>
  );
}

function useRevision(repository: Repository): number {
  const subscribe = useCallback((f: () => void) => repository.subscribe(f), [repository]);
  const revision = (): number => repository.revision;
  return useSyncExternalStore(subscribe, revision, revision);
}

/** What is being typed in the file of a node. */
interface Typed {
  /** Its folder. */
  node: string;
  text: string;
}

interface FileProps extends DemoProps {
  node: Node | undefined;
  typed: Typed | null;
  setTyped: (typed: Typed | null) => void;
}

function File({ repository, store, node, typed, setTyped }: FileProps) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const folder = typed?.node ?? node?.path ?? "";
  const path = folder === "" ? "index.md" : `${folder}/index.md`;
  const shown = repository.at(folder);
  const text = typed?.text ?? shown?.toString() ?? "";

  const write = async (value: string): Promise<void> => {
    clearTimeout(timer.current);
    await store.write(path, value);
    await repository.refresh();
  };
  const type = (value: string): void => {
    setTyped({ node: folder, text: value });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void write(value), 250);
  };
  const leave = (): void => {
    if (!typed) return;
    void write(typed.text);
    setTyped(null);
  };

  const problems = repository.validate().filter((problem) => problem.path === path);
  return (
    <div className="file">
      <label className="file__path" htmlFor="file">
        {path}
      </label>
      <div className="file__text">
        <pre aria-hidden="true" dangerouslySetInnerHTML={{ __html: `${colors(text)}\n` }} />
        <textarea
          id="file"
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(event) => type(event.target.value)}
          onBlur={leave}
        />
      </div>
      <div className="file__check" role="status">
        {problems.length === 0 ? (
          <p>The class “{shown?.type}” accepts this file.</p>
        ) : (
          problems.map(({ message, attribute }) => (
            <p key={`${attribute} ${message}`} className="is-problem">
              {attribute && <code>{attribute}</code>} {message}
            </p>
          ))
        )}
      </div>
    </div>
  );
}
