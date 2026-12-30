/** Folder names from titles. */

const LIGATURES: Record<string, string> = {
  œ: "oe",
  Œ: "oe",
  æ: "ae",
  Æ: "ae",
  ß: "ss",
  ø: "o",
  Ø: "o",
  đ: "d",
  Đ: "d",
  ł: "l",
  Ł: "l",
  þ: "th",
  ð: "d",
};

export const FALLBACK_SLUG = "node";

/**
 * Derives a folder name from a title: lowercase, accents removed, non-alphanumeric
 * characters replaced with `-`, truncated to `maxLength` characters without cutting a word
 * when possible.
 */
export function slugify(title: string, maxLength = 32): string {
  let s = title.replace(/[œŒæÆßøØđĐłŁþð]/g, (c) => LIGATURES[c] ?? c);
  s = s.normalize("NFKD").replace(/\p{M}+/gu, "");
  s = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length > maxLength) {
    const cut = s.slice(0, maxLength);
    const breaksWord = s[maxLength] !== "-";
    const lastDash = cut.lastIndexOf("-");
    // "When possible": back up to the last whole word; a first word longer than the
    // limit is cut.
    s = breaksWord && lastDash > 0 ? cut.slice(0, lastDash) : cut;
    s = s.replace(/-+$/g, "");
  }
  return s === "" ? FALLBACK_SLUG : s;
}

/** Adds a `-2`, `-3`… suffix if the name is already taken by a sibling. */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Readable title from a folder name. */
export function humanize(name: string): string {
  const s = name.replace(/[-_]+/g, " ").trim();
  return s === "" ? name : s.charAt(0).toUpperCase() + s.slice(1);
}
