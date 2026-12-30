/** Relative links between files: resolution, and rewriting when files move. */
import { rewriteDestinations, scanLinks, unlinkWhere } from "./markdown.ts";
import { dirname, isUnder, joinPath, normalizePath, rebase, relativePath } from "./paths.ts";

export interface ResolvedLink {
  /** Target path, relative to the repository root. */
  path: string;
  /** Optional anchor (`#section`). */
  hash: string;
  /** The link ends with `/` (link to a folder). */
  trailingSlash: boolean;
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

export function isExternalUrl(url: string): boolean {
  return SCHEME_RE.test(url) || url.startsWith("//");
}

/** Resolves a relative link written in `fromFile`. Returns `null` for external links. */
export function resolveLinkTarget(fromFile: string, url: string): ResolvedLink | null {
  const trimmed = url.trim();
  if (
    trimmed === "" ||
    isExternalUrl(trimmed) ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/")
  ) {
    return null;
  }
  const hashAt = trimmed.indexOf("#");
  let pathPart = hashAt >= 0 ? trimmed.slice(0, hashAt) : trimmed;
  const hash = hashAt >= 0 ? trimmed.slice(hashAt) : "";
  const queryAt = pathPart.indexOf("?");
  if (queryAt >= 0) pathPart = pathPart.slice(0, queryAt);
  let decoded = pathPart;
  try {
    decoded = decodeURI(pathPart);
  } catch {
    // badly encoded destination: keep it as is
  }
  const target = normalizePath(joinPath(dirname(fromFile), decoded));
  if (target.startsWith("..")) return null;
  return { path: target, hash, trailingSlash: decoded.endsWith("/") };
}

/** Encodes the characters that are problematic in a Markdown destination. */
export function encodeLinkPath(path: string): string {
  return path.replace(/[ ()%]/g, (c) => encodeURIComponent(c));
}

/**
 * Rewrites the links of a file moved from `oldFile` to `newFile`, whose targets may have
 * moved according to `mapPath` (old path → new path).
 */
export function rewriteLinksForMove(
  content: string,
  oldFile: string,
  newFile: string,
  mapPath: (oldPath: string) => string | undefined,
): string {
  return rewriteDestinations(content, (link) => {
    const resolved = resolveLinkTarget(oldFile, link.url);
    if (!resolved) return undefined;
    const mapped = mapPath(resolved.path);
    if (mapped === undefined && oldFile === newFile) return undefined;
    const target = mapped ?? resolved.path;
    let rel = relativePath(dirname(newFile), target);
    if (resolved.trailingSlash && !rel.endsWith("/")) rel += "/";
    const next = encodeLinkPath(rel) + resolved.hash;
    // Same target as before: keep the original spelling.
    const before = resolveLinkTarget(newFile, link.url);
    if (before && before.path === target && before.hash === resolved.hash) return undefined;
    return next;
  });
}

/** Mapping function for moving a whole folder. */
export function directoryMapper(
  oldDir: string,
  newDir: string,
): (path: string) => string | undefined {
  return (path) => (isUnder(oldDir, path) ? rebase(path, oldDir, newDir) : undefined);
}

/** Replaces with plain text the links whose target matches `shouldUnlink`. */
export function unlinkTargets(
  content: string,
  filePath: string,
  shouldUnlink: (targetPath: string) => boolean,
): string {
  return unlinkWhere(content, (link) => {
    const resolved = resolveLinkTarget(filePath, link.url);
    return resolved ? shouldUnlink(resolved.path) : false;
  });
}

/** Internal (relative) links of a document. */
export function internalLinks(content: string, filePath: string): ResolvedLink[] {
  const out: ResolvedLink[] = [];
  for (const link of scanLinks(content).links) {
    const resolved = resolveLinkTarget(filePath, link.url);
    if (resolved) out.push(resolved);
  }
  return out;
}
