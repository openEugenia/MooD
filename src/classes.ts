/** The classes installed in a repository. */
import { MoodError } from "./errors.ts";
import { Book, Library, Recording, Reference, Section } from "./library.ts";
import { Discussion, Message, Node, type NodeClass } from "./node.ts";

const BUILT_IN: readonly NodeClass[] = [
  Node,
  Discussion,
  Message,
  Library,
  Reference,
  Section,
  Book,
  Recording,
];

/**
 * Classes by type: the built-in ones, those given by the user, and those that they can contain.
 * A class of the user replaces a built-in one of the same type.
 */
export function installClasses(classes: readonly NodeClass[]): Map<string, NodeClass> {
  const installed = new Map<string, NodeClass>();
  for (const type of classes) {
    checkClass(type);
    const other = installed.get(type.type);
    if (other && other !== type)
      throw new MoodError(`Two classes have the type “${type.type}”: ${other.name}, ${type.name}.`);
    installed.set(type.type, type);
  }
  const queue = [...classes, ...BUILT_IN];
  const seen = new Set<NodeClass>();
  for (let type = queue.shift(); type; type = queue.shift()) {
    if (seen.has(type)) continue;
    seen.add(type);
    checkClass(type);
    if (!installed.has(type.type)) installed.set(type.type, type);
    queue.push(...type.children);
  }
  return installed;
}

function checkClass(type: NodeClass): void {
  if (!Object.hasOwn(type, "type"))
    throw new MoodError(`The class ${type.name} has no type of its own: add \`static type\`.`);
}
