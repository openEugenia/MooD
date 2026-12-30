/** Where the files of a repository are kept. Paths are relative to its root, with `/`. */
export interface FileStore {
  /** Every file of the repository, except those of git itself. */
  list(): Promise<string[]>;
  /** Text of a file. */
  read(path: string): Promise<string>;
  /** Content of a file of any kind. */
  readBytes(path: string): Promise<Uint8Array>;
  /**
   * Something that changes with the content of a file, if it is known without reading it: its SHA
   * in git, for example. `Repository.refresh()` then only reads the files that changed.
   */
  stamp?(path: string): string | undefined;
  /** Creates or replaces a text file, and its folders. */
  write(path: string, text: string): Promise<void>;
  /** Moves a file of any kind. */
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** A change of the repository that is not saved yet. */
export type FileChange =
  | { op: "write"; path: string; text: string }
  | { op: "move"; from: string; to: string }
  | { op: "delete"; path: string };

/** A repository of text files in memory, for tests and previews. */
export function memoryStore(files: Record<string, string> = {}): FileStore & {
  readonly files: ReadonlyMap<string, string>;
} {
  const map = new Map(Object.entries(files));
  const read = (path: string): string => {
    const text = map.get(path);
    if (text === undefined) throw new Error(`File not found: ${path}`);
    return text;
  };
  return {
    files: map,
    list: async () => [...map.keys()],
    read: async (path) => read(path),
    readBytes: async (path) => new TextEncoder().encode(read(path)),
    write: async (path, text) => void map.set(path, text),
    move: async (from, to) => {
      map.set(to, read(from));
      map.delete(from);
    },
    remove: async (path) => void map.delete(path),
  };
}
