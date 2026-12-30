/** Where the cards go: a tree from left to right, computed, never arranged by hand. */

export interface Size {
  width: number;
  height: number;
}

/** Top left corner of a card. */
export interface Point {
  x: number;
  y: number;
}

/** What the layout needs to know of a card. */
export interface TreeItem {
  key: string;
  parent: string | null;
  /** Column, from 0. */
  depth: number;
}

export interface LayoutOptions {
  columnGap?: number;
  rowGap?: number;
  /** Cards to put on one straight line, from a root. */
  line?: readonly string[];
}

/**
 * Each column is stacked on its own: the children of a card are centered on it, and pushed only as
 * far as the cards of the same column need. The siblings of the active card therefore stay right
 * above and below it, however many children it has.
 */
export function layoutTree(
  items: readonly TreeItem[],
  size: (key: string) => Size,
  options: LayoutOptions = {},
): Map<string, Point> {
  const { columnGap = 72, rowGap: gap = 14 } = options;
  const widths: number[] = [];
  for (const { depth, key } of items) widths[depth] = Math.max(widths[depth] ?? 0, size(key).width);
  const columns: number[] = [];
  widths.forEach((_, i) => {
    columns[i] = i === 0 ? 0 : columns[i - 1]! + (widths[i - 1] ?? 0) + columnGap;
  });

  const roots: string[] = [];
  const children = new Map<string, string[]>();
  for (const { key, parent } of items) {
    if (parent === null) roots.push(key);
    else children.set(parent, [...(children.get(parent) ?? []), key]);
  }
  const height = (key: string): number => size(key).height;
  const extent = (keys: readonly string[]): number =>
    keys.reduce((sum, key) => sum + height(key), 0) + Math.max(0, keys.length - 1) * gap;

  // Only a real branch from a root is aligned.
  const line: string[] = [];
  for (const key of options.line ?? []) {
    const parent = line.at(-1);
    if (parent === undefined ? !roots.includes(key) : !children.get(parent)?.includes(key)) break;
    line.push(key);
  }
  if (line.length === 0 && roots[0] !== undefined) line.push(roots[0]);
  const onLine = new Set(line);

  /** A group of siblings, from `top` down, in order. */
  type Group = { keys: string[]; top: number };
  const center = new Map<string, number>();
  const settle = (groups: Group[], anchor: number): void => {
    // The anchor stays; the groups above go up, those below go down, as far as needed.
    for (let i = anchor - 1; i >= 0; i--) {
      const below = groups[i + 1]!;
      groups[i]!.top = Math.min(groups[i]!.top, below.top - gap - extent(groups[i]!.keys));
    }
    for (let i = anchor + 1; i < groups.length; i++) {
      const above = groups[i - 1]!;
      groups[i]!.top = Math.max(groups[i]!.top, above.top + extent(above.keys) + gap);
    }
    for (const { keys, top } of groups) {
      let at = top;
      for (const key of keys) {
        center.set(key, at + height(key) / 2);
        at += height(key) + gap;
      }
    }
  };
  /** Where a group starts: its card on the line on y = 0, else centered on `middle`. */
  const topOf = (keys: readonly string[], middle: number): number => {
    const k = keys.findIndex((key) => onLine.has(key));
    if (k < 0) return middle - extent(keys) / 2;
    return -extent(keys.slice(0, k)) - (k > 0 ? gap : 0) - height(keys[k]!) / 2;
  };

  settle([{ keys: roots, top: topOf(roots, 0) }], 0);
  let previous = roots;
  for (;;) {
    // The groups of the next column, in the order of their parents down this one.
    const parents = previous
      .filter((key) => children.has(key))
      .sort((a, b) => center.get(a)! - center.get(b)!);
    if (parents.length === 0) break;
    const groups = parents.map((parent): Group => {
      const keys = children.get(parent)!;
      return { keys, top: topOf(keys, center.get(parent)!) };
    });
    // The children of the card of the line stay where they are, else the group nearest to 0.
    let anchor = parents.findIndex((p) => onLine.has(p));
    if (anchor < 0) {
      const distance = (g: Group): number => Math.abs(g.top + extent(g.keys) / 2);
      anchor = groups.reduce((best, g, i) => (distance(g) < distance(groups[best]!) ? i : best), 0);
    }
    settle(groups, anchor);
    previous = groups.flatMap((g) => g.keys);
  }

  return new Map(
    items.map(({ key, depth }) => [
      key,
      { x: columns[depth] ?? 0, y: (center.get(key) ?? 0) - height(key) / 2 },
    ]),
  );
}
