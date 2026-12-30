/** MooD: Markdown files in a git repository, as typed objects. */
export {
  Discussion,
  Message,
  Node,
  type AttributeIssue,
  type ManagedAttribute,
  type NewAttributes,
  type NodeClass,
  type Placement,
  type Role,
  type Scope,
  type Style,
  type Visibility,
} from "./node.ts";
export { Book, Library, Recording, Reference } from "./library.ts";
export { idOf, type NodeReference } from "./references.ts";
export { Repository, type RepositoryOptions } from "./repository.ts";
export { hasErrors, type Problem, type ProblemCode } from "./validate.ts";
export type { AiCall, AiProvider, AiRequest } from "./ai.ts";
export type { DescriptionStatus } from "./description.ts";
export { memoryStore, type FileChange, type FileStore } from "./store.ts";
export { AiError, ConflictError, MoodError } from "./errors.ts";
export { MarkdownDocument } from "./text/document.ts";
