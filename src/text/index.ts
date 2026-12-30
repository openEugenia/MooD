/**
 * Text and path helpers, for the classes and apps built on MooD: `@openeugenia/mood/text`. None of
 * them needs a repository, nor Node.js.
 */
export { base64ToBytes, bytesToBase64 } from "./base64.ts";
export { gitBlobSha, shortSha } from "./fingerprint.ts";
export {
  directoryMapper,
  encodeLinkPath,
  internalLinks,
  isExternalUrl,
  resolveLinkTarget,
  rewriteLinksForMove,
  unlinkTargets,
  type ResolvedLink,
} from "./links.ts";
export {
  firstParagraph,
  headings,
  markdownToText,
  scanLinks,
  truncate,
  type MarkdownHeading,
} from "./markdown.ts";
export {
  basename,
  DERIVED_FOLDER,
  dirname,
  extname,
  isReservedName,
  isUnder,
  joinPath,
  normalizePath,
  rebase,
  relativePath,
} from "./paths.ts";
export { humanize, slugify, uniqueName } from "./slug.ts";
export { paragraphs, splitText } from "./split.ts";
export { timestamp } from "./time.ts";
export { isUlid, ulid } from "./ulid.ts";
export { backedBy } from "./words.ts";
