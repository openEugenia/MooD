/** What the field of a card offers behind `/`: the methods of the node, and the nodes to add. */
import { commandsOf, type Command, type Commands } from "../commands.ts";
import { Discussion, Message, Node, type NodeClass } from "../node.ts";
import { withoutAccents } from "../text/words.ts";
import { fieldsOf } from "./fields.ts";
import { labelOf } from "./style.ts";

export interface Action {
  /** What is written after `/`. */
  name: string;
  description: string;
  /** What to write or to choose after the name; `optional`: it also runs without it. */
  input?: string;
  optional?: boolean;
  /** The nodes to choose from. */
  choices?: () => readonly Node[];
  does:
    | { kind: "command"; command: Command }
    | { kind: "add"; type: NodeClass }
    | { kind: "page" }
    | { kind: "edit" };
}

/** The commands of an app, by name; `null` takes away the action of the same name. */
export type OwnCommands = Readonly<Record<string, Command | null>>;

/** The actions on a node: those of its class first, then the nodes to add, then the others. */
export function actionsOf(node: Node): Action[] {
  const methods = [...commandsOf(node)].map(([name, command]) => actionOf(node, name, command));
  const own = new Set(
    // (Static attributes are inherited too: a class may have none of its own.)
    node.class
      .lineage()
      .flatMap((c) => (c.commands === Node.commands ? [] : Object.keys(c.commands))),
  );
  return unique([
    ...methods.filter((a) => own.has(a.name)),
    ...childClasses(node).map((type): Action => ({
      name: type.type,
      description: `Add a ${labelOf(type).toLowerCase()}`,
      input: "title",
      optional: true,
      does: { kind: "add", type },
    })),
    ...methods.filter((a) => !own.has(a.name)),
    { name: "edit", description: "Change its text and its attributes", does: { kind: "edit" } },
    { name: "page", description: "Open its page", does: { kind: "page" } },
  ]);
}

/** Those of an app come first, and replace the actions of the same name. */
export function withCommands(node: Node, own: OwnCommands, actions: readonly Action[]): Action[] {
  const given = Object.entries(own as Commands).flatMap(([name, command]) =>
    command && (command.available?.(node) ?? true) ? [actionOf(node, name, command)] : [],
  );
  return unique([...given, ...actions]).filter((a) => own[a.name] !== null);
}

function actionOf(node: Node, name: string, command: Command): Action {
  const { description } = command;
  const does = { kind: "command", command } as const;
  if (command.choice === undefined)
    return { name, description, does, ...(command.text ? { input: command.text } : {}) };
  return { name, description, does, input: command.choice, choices: () => command.choices(node) };
}

/** A method comes before a class of the same name, and a class before `/edit` and `/page`. */
const unique = (actions: readonly Action[]): Action[] =>
  actions.filter((a, i) => actions.findIndex((b) => b.name === a.name) === i);

/** The classes of the nodes that can be added to a node. */
export function childClasses(node: Node): NodeClass[] {
  const classes = [...(node.repository?.classes.values() ?? [])];
  // A discussion starts from what is written, and a message too.
  return classes.filter((c) => node.class.accepts(c) && !isDiscussion(c));
}

/** The classes of the nodes that can be at the root of a repository. */
export const rootClasses = (classes: Iterable<NodeClass>): NodeClass[] =>
  [...classes].filter((c) => !isDiscussion(c));

const isDiscussion = (type: NodeClass): boolean =>
  [Discussion, Message].some((c) => type === c || type.prototype instanceof c);

/** Whether a new node needs more than a title. */
export function needsForm(type: NodeClass): boolean {
  return type.template !== "" || fieldsOf(type).some((f) => f.required && f.name !== "title");
}

/** The actions that match what is written after `/`: first those whose name starts with it. */
export function matchingActions(actions: readonly Action[], written: string): Action[] {
  const text = simplify(written);
  const rank = ({ name, description }: Action): number => {
    if (simplify(name).startsWith(text)) return 0;
    if (simplify(name).includes(text)) return 1;
    return simplify(description).includes(text) ? 2 : 3;
  };
  return actions
    .map((action) => ({ action, rank: rank(action) }))
    .filter((a) => a.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((a) => a.action);
}

/** The nodes whose title or place matches what is written. */
export function matchingNodes(nodes: readonly Node[], written: string, limit = 50): Node[] {
  const text = simplify(written);
  const starts = nodes.filter((n) => simplify(n.title).startsWith(text));
  const contain = nodes.filter((n) => !starts.includes(n) && simplify(placeOf(n)).includes(text));
  return [...starts, ...contain].slice(0, limit);
}

/** `Demo wiki › Science › Astronomy` */
export const placeOf = (node: Node): string =>
  [...node.ancestors(), node].map((n) => n.title).join(" › ");

/** `/move Astronomy`: the name of an action, and what follows it. */
export function readAction(written: string): { name: string; input: string | null } | null {
  const parts = /^\/(\S*)(?:\s([\s\S]*))?$/.exec(written);
  return parts && { name: parts[1]!, input: parts[2] ?? null };
}

const simplify = (text: string): string => withoutAccents(text).toLowerCase().trim();
