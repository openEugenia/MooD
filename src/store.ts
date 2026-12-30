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
  /** Creates or replaces a file of any kind, and its folders. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Moves a file of any kind. */
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** A change of the repository that is not saved yet. */
export type FileChange =
  | { op: "write"; path: string; text: string }
  | { op: "write-bytes"; path: string; bytes: Uint8Array }
  | { op: "move"; from: string; to: string }
  | { op: "delete"; path: string };

/** A repository in memory, for tests and previews. `files` holds the text of its files. */
export function memoryStore(files: Record<string, string | Uint8Array> = {}): FileStore & {
  readonly files: ReadonlyMap<string, string>;
} {
  const texts = new Map<string, string>();
  /** The files that were given as bytes. */
  const binaries = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  const put = (path: string, content: string | Uint8Array): void => {
    texts.set(path, typeof content === "string" ? content : decoder.decode(content));
    if (typeof content === "string") binaries.delete(path);
    else binaries.set(path, content);
  };
  const read = (path: string): string => {
    const text = texts.get(path);
    if (text === undefined) throw new Error(`File not found: ${path}`);
    return text;
  };
  for (const [path, content] of Object.entries(files)) put(path, content);
  return {
    files: texts,
    list: async () => [...texts.keys()],
    read: async (path) => read(path),
    readBytes: async (path) => binaries.get(path) ?? new TextEncoder().encode(read(path)),
    write: async (path, text) => put(path, text),
    writeBytes: async (path, bytes) => put(path, bytes),
    move: async (from, to) => {
      put(to, binaries.get(from) ?? read(from));
      texts.delete(from);
      binaries.delete(from);
    },
    remove: async (path) => {
      texts.delete(path);
      binaries.delete(path);
    },
  };
}
