/** What an app changes in the cards. Everything else is drawn from the classes of the nodes. */
import type { ReactNode } from "react";
import type { CommandCall, CommandResult } from "../commands.ts";
import { actionsOf, withCommands, type Action, type OwnCommands } from "../graph/actions.ts";
import type { Card } from "../graph/graph.ts";

export interface CardParts {
  /** What it is, instead of the name of its class. */
  kind?: string;
  /** A small picture before it. */
  icon?: ReactNode;
  /** Its state, instead of its visibility alone. */
  badges?: ReactNode;
  /** Under its title, instead of the number of nodes that it contains. */
  summary?: ReactNode;
  /** In the active card, instead of its description. */
  body?: ReactNode;
  /** Its field; `null` for a card without one. */
  field?: CardField | null;
  /** Its commands: only asked for when they are needed. */
  commands?: () => OwnCommands;
}

export interface CardField {
  /** What to write there: “Your answer”. */
  hint?: string;
  /** Its name, for screen readers. */
  label?: string;
  /** What a message does, instead of `Node.say()`. The app saves what it changes. */
  say?(
    message: string,
    call: Pick<CommandCall<string>, "signal" | "show">,
  ): CommandResult | Promise<CommandResult>;
  /** Follows what is being written. */
  onWrite?(text: string): void;
}

/** Whether something can be written on a card. */
export function hasField(card: Card, parts: CardParts | undefined, editable: boolean): boolean {
  if (parts?.field !== undefined) return parts.field !== null;
  return editable && (card.kind === "node" || card.group === "discussions");
}

/** What the field of a card offers behind `/`. */
export function actionsFor(
  card: Card,
  parts: CardParts | undefined,
  editable: boolean,
): readonly Action[] {
  const actions = card.kind === "node" ? actionsOf(card.node) : [];
  const allowed = editable ? actions : actions.filter((a) => a.does.kind === "page");
  return parts?.commands ? withCommands(card.node, parts.commands(), allowed) : allowed;
}
