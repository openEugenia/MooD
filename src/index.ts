/** MooD: Markdown files in a git repository, as typed objects. */
export {
  Discussion,
  Message,
  Node,
  type AttributeIssue,
  type DescriptionOptions,
  type ManagedAttribute,
  type NewAttributes,
  type NewNodeOptions,
  type NodeClass,
  type Placement,
  type Role,
  type Scope,
  type Shape,
  type Style,
  type Visibility,
} from "./node.ts";
export { Book, Library, Recording, Reference, Section } from "./library.ts";
export type { Outline, OutlineOptions, OutlineProgress } from "./outline.ts";
export { idOf, type NodeReference } from "./references.ts";
export { Repository, type RepositoryOptions } from "./repository.ts";
export {
  commandsOf,
  type Command,
  type CommandCall,
  type CommandResult,
  type Commands,
  type Found,
} from "./commands.ts";
export { hasErrors, type Problem, type ProblemCode } from "./validate.ts";
export type { AiCall, AiProvider, AiRequest, Embedder, Transcriber, WritingOptions } from "./ai.ts";
export type { CompareOptions, Finding } from "./search/compare.ts";
export type { EmbedOptions, StoredEmbedding } from "./search/embeddings.ts";
export {
  searchedNodes,
  type SearchKind,
  type SearchOptions,
  type SearchResult,
} from "./search/search.ts";
export { parseDerived, type DerivedStatus, type DerivedText } from "./derived.ts";
export { memoryStore, type FileChange, type FileStore } from "./store.ts";
export { AiError, ConflictError, MoodError } from "./errors.ts";
export { MarkdownDocument } from "./text/document.ts";
