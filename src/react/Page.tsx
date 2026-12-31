/** The page of a node: everything about it that its card does not show. */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { DerivedStatus } from "../derived.ts";
import { fieldsOf } from "../graph/fields.ts";
import { familiesOf, kindOf } from "../graph/style.ts";
import { originOf } from "../import.ts";
import { MANAGED, type Node, type Role } from "../node.ts";
import { joinPath } from "../text/paths.ts";
import { formatDate } from "./CardView.tsx";
import { useMood } from "./context.ts";
import { NodeLink, Text } from "./Text.tsx";

/** What is said of a description. (Without an author, it is the beginning of the text below.) */
function creditOf(status: DerivedStatus, author: Role): string | undefined {
  if (status === "stale") return "The text has changed since this description was written.";
  return author === "ai" ? "Written by the AI, and up to date." : undefined;
}

export function Page({ node, onEdit }: { node: Node; onEdit: () => void }) {
  const { repository, revision, editable, change } = useMood();
  const [status, setStatus] = useState<DerivedStatus>();
  useEffect(() => {
    let left = false;
    node.description_status().then(
      (found) => !left && setStatus(found),
      () => undefined,
    );
    return () => void (left = true);
  }, [node, revision]);

  const file = joinPath(node.path, "index.md");
  const problems = repository.validate().filter((p) => p.path === file);
  const { created_at, modified_at } = node.attributes;
  const origin = originOf(node);
  const author = node.description_author;
  const refersTo = node.relative_nodes;
  const referredBy = node.backlinks();
  return (
    <article className="mood-page">
      <p className="mood-muted">
        {[...node.ancestors()].map((n) => (
          <Fragment key={n.path}>
            <NodeLink to={n} /> ›{" "}
          </Fragment>
        ))}
        {kindOf(node)} · {node.visibility === "public" ? "Public" : "Private"}
      </p>
      {problems.length > 0 && (
        <ul className="mood-page__problems">
          {problems.map((p) => (
            <li key={`${p.code}${p.attribute}${p.message}`}>{p.message}</li>
          ))}
        </ul>
      )}
      {(status === "current" || status === "stale") && author && (
        <section>
          <p>{node.description}</p>
          <p className="mood-muted">{creditOf(status, author)}</p>
        </section>
      )}
      <Attributes node={node} />
      {node.full_text !== "" && <Text of={node}>{node.full_text}</Text>}
      <Nodes title="Refers to" nodes={refersTo} />
      <Nodes title="Referred to by" nodes={referredBy} />
      <footer className="mood-buttons">
        <span className="mood-muted">
          {created_at && `Created ${formatDate(created_at)}`}
          {modified_at && modified_at !== created_at && `, changed ${formatDate(modified_at)}`}
          {origin && (
            <>
              {created_at && ", "}
              imported from <Value of={origin.repo} />
            </>
          )}
        </span>
        {editable && node.outdated && (
          <button
            type="button"
            onClick={() => void change(() => repository.record(node), `Update “${node.title}”`)}
          >
            Update its file to the current version of its class
          </button>
        )}
        {editable && (
          <button type="button" className="mood-button--main" onClick={onEdit}>
            Edit
          </button>
        )}
      </footer>
    </article>
  );
}

const APART = new Set(["title", "visibility", ...MANAGED]);

/** The attributes of the class, then the keys that it does not know. */
function Attributes({ node }: { node: Node }) {
  const { repository } = useMood();
  const values = node.frontmatter;
  const fields = fieldsOf(node.class).filter((f) => !APART.has(f.name));
  const known = new Set([...APART, ...fields.map((f) => f.name)]);
  const rows: [label: string, value: ReactNode][] = [];
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined || value === null) continue;
    const items = (Array.isArray(value) ? value : [value]).map((item, i) => {
      const target = field.kind === "node" ? repository.get(String(item)) : undefined;
      return (
        <Fragment key={i}>
          {i > 0 && ", "}
          {target ? <NodeLink to={target} /> : <Value of={item} />}
        </Fragment>
      );
    });
    if (items.length > 0) rows.push([field.label, items]);
  }
  for (const [name, value] of Object.entries(values))
    if (!known.has(name)) rows.push([name, <Value of={value} />]);
  if (rows.length === 0) return null;
  return (
    <dl>
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function Value({ of }: { of: unknown }) {
  const text = typeof of === "object" ? JSON.stringify(of) : String(of);
  return /^https?:\/\/\S+$/.test(text) ? (
    <a href={text} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  ) : (
    text
  );
}

function Nodes({ title, nodes }: { title: string; nodes: readonly Node[] }) {
  if (nodes.length === 0) return null;
  return (
    <section>
      <h3>{title}</h3>
      {familiesOf(nodes).map((family) => (
        <Fragment key={family.type}>
          <h4>{family.title}</h4>
          <ul>
            {family.nodes.map((n) => (
              <li key={n.path}>
                <NodeLink to={n} />
              </li>
            ))}
          </ul>
        </Fragment>
      ))}
    </section>
  );
}
