/** The form of a node, drawn from the attributes of its class: to change it, or to create it. */
import { useId, useState, type FormEvent } from "react";
import { fieldsOf, fromInput, toInput, type Field } from "../graph/fields.ts";
import { placeOf } from "../graph/actions.ts";
import type { NewAttributes, Node, NodeClass } from "../node.ts";
import { useMood } from "./context.ts";

export function NodeForm({
  node,
  type,
  parent = null,
  title = "",
  onWrite,
  save,
  onDone,
}: {
  /** The node to change, or else a new one is created in `parent`. */
  node?: Node;
  type: NodeClass;
  parent?: Node | null;
  title?: string;
  /** Something was written, that closing the window would lose. */
  onWrite: () => void;
  /** Makes the change and saves it, or throws. */
  save: (work: () => unknown, description: string) => Promise<void>;
  /** Saved, or left as it was. */
  onDone: (node: Node | null) => void;
}) {
  const { repository } = useMood();
  const fields = fieldsOf(type);
  const [before] = useState(() => {
    const attributes: Record<string, unknown> = node ? node.frontmatter : { title };
    return Object.fromEntries(fields.map((f) => [f.name, toInput(f, attributes[f.name])]));
  });
  const [inputs, setInputs] = useState(before);
  const [content, setContent] = useState(node ? node.content : type.template);
  const [error, setError] = useState("");
  const id = useId();

  const changed = fields.filter((f) => inputs[f.name] !== before[f.name]);
  const values = (some: readonly Field[]) =>
    Object.fromEntries(some.map((f) => [f.name, fromInput(f, inputs[f.name]!)]));
  const update = (node: Node): void => {
    const { title: renamed, ...attributes } = values(changed);
    if (Object.keys(attributes).length > 0) node.update(attributes);
    // (Emptied, the title is the one of its folder again.)
    if (typeof renamed === "string") node.rename(renamed);
    else if ("title" in values(changed)) node.update({ title: undefined });
    if (content !== node.content) node.write(content);
  };
  const create = (): Node => {
    const given = fields.filter((f) => fromInput(f, inputs[f.name]!) !== undefined);
    const attributes = values(given) as NewAttributes<NodeClass>;
    return parent
      ? parent.add(type, attributes, { content })
      : repository.add(type, attributes, { content });
  };
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    let written = node;
    try {
      if (node) await save(() => update(node), `Edit “${node.title}”`);
      else await save(() => void (written = create()), `Add “${inputs.title}”`);
      onDone(written!);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <form className="mood-form" onSubmit={(event) => void submit(event)}>
      {fields.map((field) => (
        <div key={field.name} className="mood-form__row">
          <label htmlFor={`${id}-${field.name}`}>
            {field.label}
            {field.required && " *"}
          </label>
          <Input
            id={`${id}-${field.name}`}
            field={field}
            value={inputs[field.name]!}
            onChange={(value) => {
              onWrite();
              setInputs((all) => ({ ...all, [field.name]: value }));
            }}
          />
        </div>
      ))}
      <div className="mood-form__row">
        <label htmlFor={`${id}-content`}>Text</label>
        <textarea
          id={`${id}-content`}
          rows={12}
          value={content}
          onChange={(event) => {
            onWrite();
            setContent(event.target.value);
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="mood-buttons">
        <button type="button" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button type="submit" className="mood-button--main">
          Save
        </button>
      </div>
    </form>
  );
}

function Input({
  id,
  field,
  value,
  onChange,
}: {
  id: string;
  field: Field;
  value: string;
  onChange: (value: string) => void;
}) {
  const { repository } = useMood();
  if (field.kind === "other")
    return (
      <p id={id} className="mood-muted">
        To change in the file of the node.
      </p>
    );
  if (field.kind === "choice" || field.kind === "boolean")
    return (
      <Choice
        id={id}
        value={value}
        onChange={onChange}
        choices={(field.kind === "boolean" ? ["true", "false"] : field.choices!).map((c) => [c, c])}
      />
    );
  if (field.kind === "node") {
    const { target } = field;
    const type = typeof target === "string" ? repository.classes.get(target) : target;
    const nodes = type ? repository.find(type).filter((n) => n.id !== "") : [];
    const chosen = field.list ? value.split("\n").filter((v) => v !== "") : [];
    const choices = nodes
      .filter((n) => !chosen.includes(n.id))
      .map((n) => [n.id, placeOf(n)] as const);
    if (!field.list) return <Choice id={id} value={value} onChange={onChange} choices={choices} />;
    return (
      <div className="mood-form__nodes">
        {chosen.map((c) => (
          <button
            key={c}
            type="button"
            title="Remove"
            onClick={() => onChange(chosen.filter((other) => other !== c).join("\n"))}
          >
            {repository.get(c)?.title ?? c} ×
          </button>
        ))}
        <Choice
          id={id}
          value=""
          onChange={(added) => onChange([...chosen, added].join("\n"))}
          choices={choices}
          empty="Add…"
        />
      </div>
    );
  }
  if (field.list)
    return (
      <textarea
        id={id}
        rows={Math.max(2, value.split("\n").length)}
        placeholder="One per line"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  return (
    <input
      id={id}
      data-autofocus={field.name === "title" ? "" : undefined}
      type={field.kind === "number" ? "number" : "text"}
      step="any"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function Choice({
  id,
  value,
  choices,
  onChange,
  empty = "—",
}: {
  id: string;
  value: string;
  choices: readonly (readonly [value: string, label: string])[];
  onChange: (value: string) => void;
  empty?: string;
}) {
  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{empty}</option>
      {/* A value that is not among the choices is kept until another one is chosen. */}
      {value !== "" && !choices.some(([v]) => v === value) && <option>{value}</option>}
      {choices.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}
