/** The cards of the graph, drawn from the classes of the nodes. */
import { Handle, Position, type Node as FlowNode, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties } from "react";
import type { Card } from "../graph/graph.ts";
import { contentsOf, kindOf, styleOf } from "../graph/style.ts";
import { Message, type Node } from "../node.ts";
import { useMood } from "./context.ts";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { Text } from "./Text.tsx";

/** What a command has done so far. */
export interface Task {
  name: string;
  text: string;
  /** Its result is a new node: the text is shown in a card of its own. */
  writes: boolean;
}

export type CardNode = FlowNode<
  {
    card: Card;
    active: boolean;
    /** On the way from the root to the active card. */
    branch: boolean;
    task: Task | undefined;
    revision: number;
  },
  "card"
>;

export const CardView = memo(function CardView({ data }: NodeProps<CardNode>) {
  const { repository, stop } = useMood();
  const { card, active, branch, task } = data;
  const { color, shape } = styleOf(card.node.class, repository.classes);
  const kind = card.kind === "node" ? shape : card.kind === "draft" ? "bubble" : "group";
  const state = `${active ? " is-active" : ""}${branch ? " is-branch" : ""}`;
  return (
    <div
      className={`mood-card mood-card--${kind}${state}`}
      style={{ "--mood-accent": color } as CSSProperties}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      {card.kind === "node" && <NodeCard card={card} active={active} />}
      {card.kind === "group" && <GroupCard card={card} active={active} />}
      {card.kind === "draft" && (
        <>
          <div className="mood-card__head">
            <span className="mood-card__kind">AI</span>
          </div>
          {task?.text ? <Text of={card.node}>{task.text}</Text> : <p role="status">Reading…</p>}
        </>
      )}
      {task && (card.kind === "draft" || !task.writes) && (
        <div className="mood-card__task" role={card.kind === "draft" ? undefined : "status"}>
          {card.kind === "node" && <span>{task.text || `/${task.name}…`}</span>}
          <button type="button" className="nodrag" onClick={() => stop(card.key)}>
            Stop
          </button>
        </div>
      )}
      {!active && !branch && card.kind === "node" && card.count > 0 && (
        <span className="mood-card__more" title={childrenOf(card)}>
          {card.count}
          <Icon name="more" />
        </span>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
});

function NodeCard({ card, active }: { card: Card; active: boolean }) {
  const { editable, renderCard, restored } = useMood();
  const { node } = card;
  const message = node instanceof Message;
  const date = node.attributes.created_at;
  return (
    <>
      <div className="mood-card__head">
        <span className="mood-card__kind">{message ? authorOf(node) : kindOf(node)}</span>
        {message && date && <time dateTime={date}>{formatDate(date)}</time>}
        <VisibilityButton node={node} active={active} />
      </div>
      {message ? (
        <div className="mood-card__message nodrag nopan nowheel">
          <Text of={node}>{node.content || "…"}</Text>
        </div>
      ) : (
        <div className="mood-card__title">{node.title}</div>
      )}
      {!message && node.children.length > 0 && (
        <div className="mood-card__contents">
          {contentsOf(node)
            .map((c) => c.text)
            .join(" · ")}
        </div>
      )}
      {active && (
        <div className="mood-card__body nodrag nopan">
          {!message && node.description !== "" && (
            <p className="mood-card__description nowheel">{node.description}</p>
          )}
          {renderCard?.(node)}
          {editable && <Field key={`${card.key} ${restored}`} card={card} />}
        </div>
      )}
    </>
  );
}

function GroupCard({ card, active }: { card: Card; active: boolean }) {
  const { editable, restored } = useMood();
  return (
    <>
      <div className="mood-card__title">{groupTitle(card)}</div>
      {active && editable && card.group === "discussions" && (
        <div className="mood-card__body nodrag nopan">
          <Field key={`${card.key} ${restored}`} card={card} />
        </div>
      )}
    </>
  );
}

/** Its visibility; a click changes it. */
function VisibilityButton({ node, active }: { node: Node; active: boolean }) {
  const { editable, change } = useMood();
  const { visibility } = node;
  const label = visibility === "public" ? "Public" : "Private";
  if (!active || !editable)
    return (
      <span className="mood-card__visibility" title={label}>
        <Icon name={visibility} />
        <span className="mood-hidden">{label}</span>
      </span>
    );
  const next = visibility === "public" ? "private" : "public";
  return (
    <button
      type="button"
      className="mood-card__visibility nodrag"
      title={`${label}: make it ${next}`}
      aria-label={`${label}: make it ${next}`}
      onClick={() => void change(() => node.update({ visibility: next }))}
    >
      <Icon name={visibility} />
    </button>
  );
}

const authorOf = (message: Message): string => (message.author === "ai" ? "AI" : "You");

export const groupTitle = (card: Card): string =>
  `${card.group === "references" ? "References" : "Discussions"} (${card.count})`;

const childrenOf = ({ count }: Card): string => (count === 1 ? "1 child" : `${count} children`);

/** What a screen reader says of a card. */
export function cardLabel(card: Card): string {
  if (card.kind === "group") return groupTitle(card);
  if (card.kind === "draft") return "Answer of the AI, being written";
  const { node } = card;
  const kind = node instanceof Message ? authorOf(node) : kindOf(node);
  return `${kind}: ${node.title}${card.count > 0 ? `, ${childrenOf(card)}` : ""}`;
}

export function formatDate(date: string): string {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime())
    ? date
    : parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
