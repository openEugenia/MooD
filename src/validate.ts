/** Checks a repository, in particular after its files were edited by hand. */
import { descriptionProblems } from "./description.ts";
import type { Node, NodeClass } from "./node.ts";
import type { Repository } from "./repository.ts";
import { joinPath } from "./text/paths.ts";

export type ProblemCode =
  | "unreadable" // the frontmatter is missing or is not valid YAML
  | "unknown-type" // no installed class has this type: the node is read as a `Node`
  | "invalid-attribute" // the class does not accept an attribute
  | "duplicate-id" // two nodes have the same identifier
  | "misplaced" // the class of the parent does not accept this node
  | "unknown-node" // an attribute refers to a node that does not exist
  | "wrong-class" // an attribute refers to a node of another class
  | "broken-link" // a relative link leads nowhere
  | "broken-rule" // a rule of the class
  | "public-under-private" // everyone would see where a private node is
  | "private-description" // the public description was made from a private node
  | "outdated-description" // the public description was made from a node that is deleted
  | "incomplete" // published without something that refers to a private node
  | "old-version" // written with an earlier version of its class: `migrate()` updates it
  | "newer-version"; // written with a later version than the installed one

export interface Problem {
  level: "error" | "warning";
  code: ProblemCode;
  message: string;
  /** File concerned. */
  path: string;
  /** Attribute concerned: `references.0`. */
  attribute?: string;
}

export function validateRepository(repository: Repository): Problem[] {
  const paths = repository.paths();
  return repository.tree().flatMap((node) => validateNode(repository, node, paths));
}

function validateNode(repository: Repository, node: Node, paths: ReadonlySet<string>): Problem[] {
  const problems: Problem[] = [];
  const report = (
    level: Problem["level"],
    code: ProblemCode,
    message: string,
    attribute?: (string | number)[],
  ): void => {
    problems.push({
      level,
      code,
      message,
      path: joinPath(node.path, "index.md"),
      ...(attribute && attribute.length > 0 ? { attribute: attribute.join(".") } : {}),
    });
  };

  if (node.unreadable) {
    report("error", "unreadable", node.unreadable);
    return problems;
  }
  const known = node.type === node.class.type;
  if (!known)
    report(
      "warning",
      "unknown-type",
      `No class has the type “${node.type}”: read as a plain node.`,
    );

  for (const issue of node.issues)
    report("error", "invalid-attribute", issue.message, issue.attribute);

  const first = node.id === "" ? undefined : repository.get(node.id);
  if (first && first !== node)
    report("error", "duplicate-id", `“${first.path || "/"}” has the same identifier.`, ["id"]);

  const { parent } = node;
  if (known && parent && !parent.class.accepts(node.class))
    report(
      "error",
      "misplaced",
      `A node of type “${parent.type}” cannot contain a “${node.type}”.`,
    );

  if (node.visibility === "public") {
    if (!node.is_public && node.attributes.visibility === "public")
      report("error", "public-under-private", "It is public, but a node that contains it is not.");
    problems.push(...descriptionProblems(repository, node));
  }

  for (const { id, target, attribute } of node.references()) {
    const other = repository.get(id);
    if (!other) {
      report("error", "unknown-node", `No node has the identifier “${id}”.`, attribute);
      continue;
    }
    // The class of a node, or the one that is expected, may not be installed: nothing to check.
    const type = typeof target === "string" ? repository.classes.get(target) : target;
    if (type && !isA(other, type) && other.type === other.class.type)
      report(
        "error",
        "wrong-class",
        `“${other.title}” is of type “${other.type}”, and “${type.type}” is expected.`,
        attribute,
      );
  }

  for (const link of node.links())
    if (!paths.has(link.path))
      report("warning", "broken-link", `The link to “${link.path}” leads nowhere.`);

  for (const message of node.rules()) report("error", "broken-rule", message);

  if (known && node.outdated)
    report(
      "warning",
      "old-version",
      `Written with an earlier version of “${node.type}”: migrate() brings it to version ${node.class.version}.`,
    );
  if (known && node.written_version > node.class.version)
    report(
      "warning",
      "newer-version",
      `Written with version ${node.written_version} of “${node.type}”; version ${node.class.version} is installed.`,
    );
  return problems;
}

function isA(node: Node, type: NodeClass): boolean {
  return node instanceof type;
}

export function hasErrors(problems: readonly Problem[]): boolean {
  return problems.some((p) => p.level === "error");
}
