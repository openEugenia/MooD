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
  type NewPlace,
  type NodeClass,
  type Origin,
  type Placement,
  type Role,
  type Scope,
  type Shape,
  type Style,
  type Visibility,
} from "./node.ts";
export { Book, Library, Recording, Reference, Section } from "./library.ts";
export { outlineByAi, type Outline, type OutlineOptions, type OutlineProgress } from "./outline.ts";
export { idOf, type NodeReference } from "./references.ts";
export { Repository, type RepositoryOptions } from "./repository.ts";
export {
  originOf,
  type Import,
  type ImportCheck,
  type ImportOptions,
  type ImportPlace,
  type ImportSource,
  type ImportStatus,
  type UpdateOptions,
} from "./import.ts";
export type { Publication, PublicationOptions, PublishedFile } from "./publish.ts";
export {
  commandsOf,
  type Command,
  type CommandCall,
  type CommandResult,
  type Commands,
  type Found,
} from "./commands.ts";
export { hasErrors, type Problem, type ProblemCode } from "./validate.ts";
export {
  embedTexts,
  type AiCall,
  type AiProvider,
  type AiRequest,
  type Embedder,
  type EmbedTextsOptions,
  type Transcriber,
  type WritingOptions,
} from "./ai.ts";
export type { CompareOptions, Finding } from "./search/compare.ts";
export type { EmbedOptions, StoredEmbedding } from "./search/embeddings.ts";
export {
  searchedNodes,
  type SearchKind,
  type SearchOptions,
  type SearchResult,
  type SearchStep,
} from "./search/search.ts";
export type { Places } from "./search/tree.ts";
export { parseDerived, type DerivedStatus, type DerivedText } from "./derived.ts";
export { memoryStore, type FileChange, type FileStore } from "./store.ts";
export { AiError, ConflictError, MoodError } from "./errors.ts";
export { MarkdownDocument } from "./text/document.ts";
