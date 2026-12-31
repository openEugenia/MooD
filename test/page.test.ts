/** The diagram at the top of the page says what the classes say, and its drawing is up to date. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { installClasses } from "../src/classes.ts";
import type { NodeClass } from "../src/index.ts";
import { Author } from "../examples/author/classes.ts";
import { membersOf } from "../page/files.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const diagram = read("../page/classes.mmd");
const members = membersOf(diagram);
const installed = [...installClasses([Author]).values()];
const classOf = (name: string): NodeClass => installed.find((type) => type.name === name)!;

/** The attributes in the frontmatter, and what the class computes or does. */
const has = (type: NodeClass, member: string): boolean => {
  const name = member.replace(/\(.*/, "");
  if (!(name in type.prototype)) return name in type.schema.shape;
  const { value } = Object.getOwnPropertyDescriptor(
    type.lineage().find((c) => Object.hasOwn(c.prototype, name))!.prototype,
    name,
  )!;
  return member.endsWith(")") === (typeof value === "function");
};

describe("diagram of the page", () => {
  it("has the classes of the example", () => {
    expect([...members.keys()]).toEqual(["Node", "Author", "Library", "Reference", "Section"]);
  });

  it.each([...members])("%s has the members that are drawn, and adds them", (name, drawn) => {
    const type = classOf(name);
    const parent = type.lineage()[1];
    expect(drawn.filter((member) => !has(type, member))).toEqual([]);
    expect(drawn.filter((member) => parent && has(parent, member))).toEqual([]);
  });

  it("says which classes contain others", () => {
    const arrows = [...diagram.matchAll(/^ *(\w+) (<\|--|\*--) (\w+)$/gm)];
    expect(arrows).toHaveLength(7);
    for (const [, from, arrow, to] of arrows)
      if (arrow === "*--") expect(classOf(from!).accepts(classOf(to!)), `${from} ${to}`).toBe(true);
      else expect(classOf(to!).lineage()).toContain(classOf(from!));
  });

  it("is drawn as it is written (`pnpm page:diagram`)", () => {
    const texts = [...read("../page/classes.svg").matchAll(/>([^<>\n]+)</g)].map(
      ([, text]) => text,
    );
    expect(texts).toEqual([...members].flatMap(([name, drawn]) => [name, ...drawn]));
  });
});
