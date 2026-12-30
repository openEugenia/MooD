import { describe, expect, it } from "vitest";
import { MarkdownDocument, Node } from "../src/index.ts";

describe("a document", () => {
  it("keeps comments, order and unknown keys when an attribute changes", () => {
    const text =
      "---\n# who\nid: a\ntitle: Old   # to change\ncustom:\n  - x\ntags:\n  - one\n---\n\nText  with   spaces\n\n\n* list\n";
    const document = MarkdownDocument.parse(text);
    expect(document.toString()).toBe(text);
    document.patch({ title: "New", tags: ["one", "two"] });
    expect(document.toString()).toBe(
      "---\n# who\nid: a\ntitle: New # to change\ncustom:\n  - x\ntags:\n  - one\n  - two\n---\n\nText  with   spaces\n\n\n* list\n",
    );
  });

  it("writes short lists on one line, and quotes what YAML would misread", () => {
    const document = MarkdownDocument.create({ id: "1021", tags: ["a", "b"], title: "x: y" }, "Hi");
    expect(document.toString()).toBe('---\nid: "1021"\ntags: [a, b]\ntitle: "x: y"\n---\n\nHi\n');
    expect(MarkdownDocument.parse(document.toString()).data).toEqual({
      id: "1021",
      tags: ["a", "b"],
      title: "x: y",
    });
  });

  it("does not take a horizontal rule for a frontmatter", () => {
    const document = MarkdownDocument.parse("Text\n\n---\n\nMore\n");
    expect(document.error).toBe("No YAML frontmatter.");
    expect(document.content).toBe("Text\n\n---\n\nMore");
  });

  it("refuses to modify an invalid frontmatter, which it would lose", () => {
    const text = "---\ntitle: [unclosed\n---\n\nText\n";
    const document = MarkdownDocument.parse(text);
    expect(document.error).toMatch(/^Invalid YAML frontmatter/);
    expect(() => document.patch({ title: "x" })).toThrow(/Invalid YAML/);
    expect(document.toString()).toBe(text);
  });

  it("reads files written on Windows", () => {
    const document = MarkdownDocument.parse("---\r\ntitle: A\r\n---\r\n\r\nText\r\n");
    expect([document.data.title, document.content]).toEqual(["A", "Text"]);
  });
});

describe("a node read alone", () => {
  it("has attributes and content, but no repository", () => {
    const node = Node.parse("---\nid: a\ntitle: Alone\n---\n\nFirst paragraph.\n\nSecond.\n");
    expect([node.title, node.description, node.visibility]).toEqual([
      "Alone",
      "First paragraph.",
      "private",
    ]);
    expect(node.parent).toBeNull();
    expect(node.update({ tags: ["x"] }).tags).toEqual(["x"]);
    expect(() => node.discuss("Hello")).toThrow(/not in a repository/);
  });
});
