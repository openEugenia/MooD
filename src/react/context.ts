/** What the graph gives to its cards and its windows. */
import { createContext, useContext, type ReactNode, type RefObject } from "react";
import type { Action } from "../graph/actions.ts";
import type { Graph } from "../graph/graph.ts";
import type { Node, NodeClass } from "../node.ts";
import type { Repository } from "../repository.ts";
import type { SearchKind } from "../search/search.ts";

/** The place where something is asked: a card. */
export interface Asked {
  key: string;
  node: Node;
}

/** What a user lets the AI read, and the kinds of search they chose. */
export interface Reading {
  /** The whole repository, instead of the current tree. */
  everything: boolean;
  /** `null`: all those whose model is given. */
  kinds: readonly SearchKind[] | null;
}

export interface Mood {
  repository: Repository;
  graph: Graph;
  /** The nodes change in place: what depends on them depends on this number. */
  revision: number;
  editable: boolean;
  reading: Reading;
  setReading(reading: Reading): void;
  /** Makes a card the active one. */
  go(key: string): void;
  /** Goes to a node, at its place in the tree; the Back button comes back. */
  follow(node: Node): void;
  /** Writes a message on a card. */
  say(on: Asked, message: string): void;
  /** Runs an action, with what was written after its name or the node that was chosen. */
  act(on: Asked, action: Action, input: string | Node): void;
  /** Runs something else on the nodes, then saves; what fails is shown. */
  change(work: () => unknown): Promise<boolean>;
  add(type: NodeClass, parent: Node | null, title?: string): void;
  stop(key: string): void;
  /** What is written in the field of a card and not sent yet. */
  unsent: Map<string, string>;
  /** Changes when a message that could not be sent is put back in its field. */
  restored: number;
  /** The field of the active card. */
  field: RefObject<HTMLTextAreaElement | null>;
  focusCard(): void;
  renderCard: ((node: Node) => ReactNode) | undefined;
}

export const MoodContext = createContext<Mood | null>(null);

export function useMood(): Mood {
  const mood = useContext(MoodContext);
  if (!mood) throw new Error("This component belongs in a <MoodGraph>.");
  return mood;
}
