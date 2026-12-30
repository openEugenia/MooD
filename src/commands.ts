/** The methods that the interface offers behind `/`, declared by the classes. */
import type { Node } from "./node.ts";
import type { SearchOptions } from "./search/search.ts";

export interface CommandCall<Input> {
  /** What was written after the name of the command, or the node that was chosen. */
  input: Input;
  /** What the user lets the AI read, and the kinds of search they chose. */
  reading: SearchOptions;
  /** The user may stop the command. */
  signal: AbortSignal;
  /** Shows what is done so far: a step, or the beginning of a text. */
  show(text: string): void;
}

/** A node to show in a list, and why it is there. */
export interface Found {
  node: Node;
  reason?: string;
}

/** A node that becomes the active card, nodes to list, or a sentence to show. */
export type CommandResult = Node | readonly Found[] | string | undefined;

interface CommandBase<N> {
  /** What it does, in a few words. */
  description: string;
  /** Whether it makes sense for this node, now. */
  available?(node: N): boolean;
  /** Question to answer before it runs. */
  confirm?(node: N): string;
  /** Its result is a new node, whose text is shown while it is being written. */
  writes?: boolean;
  /** It saves what it changes itself: a command of an app. */
  saves?: boolean;
}

/** Runs at once. */
interface PlainCommand<N> extends CommandBase<N> {
  text?: undefined;
  choice?: undefined;
  suits?: undefined;
  run(node: N, call: CommandCall<undefined>): CommandResult | Promise<CommandResult>;
}

/** Needs a text after its name: `/rename The Black Moon`. */
interface TextCommand<N> extends CommandBase<N> {
  /** What to write, in a few words: `new title`. */
  text: string;
  choice?: undefined;
  /**
   * Proposes the command for a message being written that suits it better, with these words:
   * “Extract its knowledge”, for a long text.
   */
  suits?(node: N, text: string): string | undefined;
  run(node: N, call: CommandCall<string>): CommandResult | Promise<CommandResult>;
}

/** Needs a node, chosen in a list: `/move Astronomy`. */
interface NodeCommand<N> extends CommandBase<N> {
  /** What to choose, in a few words: `new parent`. */
  choice: string;
  text?: undefined;
  suits?: undefined;
  choices(node: N): readonly Node[];
  run(node: N, call: CommandCall<Node>): CommandResult | Promise<CommandResult>;
}

export type Command<N extends Node = Node> = PlainCommand<N> | TextCommand<N> | NodeCommand<N>;

/** Commands by name, the one of a method. */
export type Commands<N extends Node = Node> = Record<string, Command<N>>;

/** The commands of a node: those of its class first, then those it inherits. */
export function commandsOf(node: Node): Map<string, Command> {
  const commands = new Map<string, Command>();
  const seen = new Set<string>();
  for (const type of node.class.lineage()) {
    for (const [name, command] of Object.entries(type.commands)) {
      if (seen.has(name)) continue;
      seen.add(name);
      if (command.available?.(node) ?? true) commands.set(name, command);
    }
  }
  return commands;
}

/** Runs a command with what was written after its name, or the node that was chosen. */
export async function runCommand(
  command: Command,
  node: Node,
  call: CommandCall<string | Node>,
): Promise<CommandResult> {
  // (The kind of command says which one it expects.)
  const { run } = command as { run: (node: Node, call: CommandCall<unknown>) => CommandResult };
  return run.call(command, node, call);
}
