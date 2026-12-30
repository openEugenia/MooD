import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError, Node, Repository } from "../src/index.ts";
import { folder } from "../src/fs.ts";
import { file } from "./helpers.ts";

let root: string;

async function put(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

const text = (path: string): Promise<string> => readFile(join(root, path), "utf8");
const list = async (): Promise<string[]> => (await folder(root).list()).sort();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mood-"));
  await put("a/index.md", file({ id: "a", type: "node", title: "A" }, "[B](b/index.md)"));
  await put("a/b/index.md", file({ id: "b", type: "node", title: "B" }));
  await put("a/b/scan.pdf", new Uint8Array([0xff, 0x00, 0xfe]));
  await put("c/index.md", file({ id: "c", type: "node", title: "C" }));
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("a repository on disk", () => {
  it("saves a move, binary files included, and leaves no empty folder", async () => {
    const repository = await Repository.open(folder(root));
    repository.get("b")!.move(repository.get("c")!);
    await repository.save();
    expect(await list()).toEqual(["a/index.md", "c/b/index.md", "c/b/scan.pdf", "c/index.md"]);
    expect(await readdir(join(root, "a"))).toEqual(["index.md"]);
    expect([...(await readFile(join(root, "c/b/scan.pdf")))]).toEqual([0xff, 0x00, 0xfe]);
    expect(await text("a/index.md")).toContain("[B](../c/b/index.md)");
    // Read again, it is the same.
    const again = await Repository.open(folder(root));
    expect(again.validate()).toEqual([]);
    expect(again.tree().map((n) => n.toString())).toEqual(
      repository.tree().map((n) => n.toString()),
    );
  });

  it("does not overwrite what someone else changed", async () => {
    const repository = await Repository.open(folder(root));
    repository.get("a")!.update({ title: "Mine" });
    repository.get("c")!.add(Node, { title: "New" });
    await put("a/index.md", file({ id: "a", type: "node", title: "Theirs" }));
    await put("c/new/index.md", "Someone else's");
    const error = await repository.save().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).paths).toEqual(["a/index.md", "c/new/index.md"]);
    expect(await text("a/index.md")).toContain("Theirs");
    expect(await text("c/new/index.md")).toBe("Someone else's");
  });

  it("exchanges two folders", async () => {
    await put("x/index.md", file({ id: "x", type: "node", title: "X" }));
    await put("x/f.bin", "from x");
    await put("y/index.md", file({ id: "y", type: "node", title: "Y" }));
    await put("y/f.bin", "from y");
    const repository = await Repository.open(folder(root));
    repository.get("x")!.rename("Z");
    repository.get("y")!.rename("X");
    repository.get("x")!.rename("Y");
    await repository.save();
    expect([await text("x/f.bin"), await text("y/f.bin")]).toEqual(["from y", "from x"]);
    expect([await text("x/index.md"), await text("y/index.md")].map((t) => t.slice(0, 12))).toEqual(
      ['---\nid: "y"\n', '---\nid: "x"\n'],
    );
    expect((await list()).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("survives a folder whose name only changes case", async () => {
    await put("Lilith/index.md", file({ id: "li", type: "node", title: "Old" }, "Text"));
    const repository = await Repository.open(folder(root));
    repository.get("li")!.rename("Lilith");
    await repository.save();
    const again = await Repository.open(folder(root));
    expect(again.get("li")!.content).toBe("Text");
  });

  it("ignores git and symbolic links, and never leaves the folder", async () => {
    await put(".git/index.md", file({ id: "git", type: "node" }));
    await symlink(tmpdir(), join(root, "outside"));
    expect(await list()).toEqual(["a/b/index.md", "a/b/scan.pdf", "a/index.md", "c/index.md"]);
    await expect(folder(root).write("../out.md", "x")).rejects.toThrow(/outside/);
  });
});
