/** The cards of the graph, drawn from the classes of the nodes. */
import { Handle, Position, type Node as FlowNode, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties, type ReactNode } from "react";
import type { Card } from "../graph/graph.ts";
import { countsOf, kindOf, styleOf } from "../graph/style.ts";
import { Message, type Node, type Shape } from "../node.ts";
import { useMood } from "./context.ts";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { hasField, type CardParts } from "./parts.ts";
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
    /** What the app changes in it. */
    parts: CardParts | undefined;
    revision: number;
  },
  "card"
>;

export const CardView = memo(function CardView({ data }: NodeProps<CardNode>) {
  const { repository, stop } = useMood();
  const { card, active, branch, task, parts } = data;
  const style = { ...styleOf(card.node.class, repository.classes), ...lookOf(card) };
  const kind = card.kind === "draft" ? "bubble" : card.kind === "group" ? "group" : style.shape;
  const state = `${active ? " is-active" : ""}${branch ? " is-branch" : ""}`;
  return (
    <div
      className={`mood-card mood-card--${kind}${state}`}
      style={{ "--mood-accent": style.color } as CSSProperties}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      {(card.kind === "node" || card.kind === "extra") && (
        <FullCard card={card} active={active} parts={parts} />
      )}
      {card.kind === "group" && <GroupCard card={card} active={active} parts={parts} />}
      {card.kind === "draft" && (
        <>
          <div className="mood-card__head">
            <Kind icon={parts?.icon}>{parts?.kind ?? "AI"}</Kind>
          </div>
          {task?.text ? <Text of={card.node}>{task.text}</Text> : <p role="status">Reading…</p>}
        </>
      )}
      {task && (card.kind === "draft" || !task.writes) && (
        <div className="mood-card__task" role={card.kind === "draft" ? undefined : "status"}>
          {card.kind !== "draft" && (
            <span>{task.text || (task.name === "say" ? "Sending…" : `/${task.name}…`)}</span>
          )}
          <button type="button" className="nodrag" onClick={() => stop(card.key)}>
            Stop
          </button>
        </div>
      )}
      {!active && !branch && card.kind !== "group" && card.count > 0 && (
        <span className="mood-card__more" title={childrenOf(card)}>
          {card.count}
          <Icon name="more" />
        </span>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
});

type PartProps = { card: Card; active: boolean; parts: CardParts | undefined };

/** The color and the shape of a card of the app, if it gives them. */
function lookOf({ extra }: Card): Partial<{ color: string; shape: Shape }> {
  return {
    ...(extra?.color ? { color: extra.color } : {}),
    ...(extra?.shape ? { shape: extra.shape } : {}),
  };
}

function Kind({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="mood-card__kind">
      {icon} {children}
    </span>
  );
}

function FullCard({ card, active, parts }: PartProps) {
  const { editable, restored } = useMood();
  const { node, extra } = card;
  const message = !extra && node instanceof Message;
  const date = node.attributes.created_at;
  const contents = extra ? "" : textOf(node);
  return (
    <>
      <div className="mood-card__head">
        <Kind icon={parts?.icon}>{parts?.kind ?? whatIs(card)}</Kind>
        {message && date && <time dateTime={date}>{formatDate(date)}</time>}
        {parts?.badges ?? (!extra && <VisibilityButton node={node} active={active} />)}
      </div>
      {message ? (
        <div className="mood-card__message nodrag nopan nowheel">
          <Text of={node}>{node.content || "…"}</Text>
        </div>
      ) : (
        <div className="mood-card__title">{titleOf(card)}</div>
      )}
      {parts?.summary !== undefined ? (
        <div className="mood-card__contents">{parts.summary}</div>
      ) : (
        !message && contents !== "" && <div className="mood-card__contents">{contents}</div>
      )}
      {active && (
        <div className="mood-card__body nodrag nopan">
          {parts?.body !== undefined
            ? parts.body
            : !message &&
              !extra &&
              node.description !== "" && (
                <p className="mood-card__description nowheel">{node.description}</p>
              )}
          {hasField(card, parts, editable) && (
            <Field key={`${card.key} ${restored}`} card={card} parts={parts} />
          )}
        </div>
      )}
    </>
  );
}

/** `2 categories · 1 knowledge item` */
const textOf = (node: Node): string =>
  node instanceof Message
    ? ""
    : countsOf(node)
        .map((c) => c.text)
        .join(" · ");

function GroupCard({ card, active, parts }: PartProps) {
  const { editable, restored } = useMood();
  return (
    <>
      <div className="mood-card__title">
        {parts?.icon} {titleOf(card)}
      </div>
      {active && hasField(card, parts, editable) && (
        <div className="mood-card__body nodrag nopan">
          <Field key={`${card.key} ${restored}`} card={card} parts={parts} />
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
      onClick={() =>
        void change(() => node.update({ visibility: next }), `Make “${node.title}” ${next}`)
      }
    >
      <Icon name={visibility} />
    </button>
  );
}

const authorOf = (message: Message): string => (message.author === "ai" ? "AI" : "You");

const childrenOf = ({ count }: Card): string => (count === 1 ? "1 child" : `${count} children`);

const whatIs = ({ node, extra }: Card): string =>
  extra?.kind ?? (node instanceof Message ? authorOf(node) : kindOf(node));

function titleOf(card: Card): string {
  if (card.kind !== "group") return card.extra?.title ?? card.node.title;
  const title = card.family?.title ?? (card.group === "references" ? "References" : "Discussions");
  return `${title} (${card.count})`;
}

/** What a screen reader says of a card. */
export function cardLabel(card: Card, parts?: CardParts): string {
  if (card.kind === "group") return titleOf(card);
  if (card.kind === "draft") return "Answer of the AI, being written";
  const more = card.count > 0 ? `, ${childrenOf(card)}` : "";
  return `${parts?.kind ?? whatIs(card)}: ${titleOf(card)}${more}`;
}

export function formatDate(date: string): string {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime())
    ? date
    : parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
