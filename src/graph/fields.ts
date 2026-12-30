/** The attributes of a class as the fields of a form, from its schema. */
import type { z } from "zod";
import type { NodeClass } from "../node.ts";
import { targetOf } from "../references.ts";
import { humanize } from "../text/slug.ts";

export interface Field {
  name: string;
  label: string;
  required: boolean;
  /** `other`: too complex for a form, to change in the file. */
  kind: "text" | "number" | "boolean" | "choice" | "node" | "other";
  /** Several values. */
  list: boolean;
  /** The values of a `choice`. */
  choices?: readonly string[];
  /** The class of a `node`, or its type. */
  target?: NodeClass | string;
}

const MANAGED = new Set(["id", "type", "type_version", "created_at", "modified_at"]);

export function fieldsOf(type: NodeClass): Field[] {
  return Object.entries(type.schema.shape as Record<string, z.core.$ZodType>)
    .filter(([name]) => !MANAGED.has(name))
    .map(([name, schema]) => ({
      name,
      label: humanize(name),
      // (The title is optional in the files, where the folder can replace it.)
      required: name === "title" || !schema._zod.optin,
      ...describe(schema),
    }));
}

type Kind = Pick<Field, "kind" | "list" | "choices" | "target">;

function describe(schema: z.core.$ZodType): Kind {
  const target = targetOf(schema);
  if (target) return { kind: "node", list: false, target };
  const def = (schema as z.core.$ZodTypes)._zod.def;
  switch (def.type) {
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "nonoptional":
    case "readonly":
    case "catch":
      return describe(def.innerType);
    case "string":
      return { kind: "text", list: false };
    case "number":
      return { kind: "number", list: false };
    case "boolean":
      return { kind: "boolean", list: false };
    case "enum":
      return { kind: "choice", list: false, choices: Object.values(def.entries).map(String) };
    case "array": {
      const item = describe(def.element);
      return item.list || (item.kind !== "text" && item.kind !== "node")
        ? { kind: "other", list: false }
        : { ...item, list: true };
    }
    default:
      return { kind: "other", list: false };
  }
}

/** What a form shows for a value. */
export function toInput(field: Field, value: unknown): string {
  if (value === undefined || value === null) return "";
  return Array.isArray(value) ? value.join("\n") : String(value);
}

/** The value of what was written in a form; nothing written removes the attribute. */
export function fromInput(field: Field, input: string): unknown {
  if (field.list) {
    const items = input
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    return items.length > 0 ? items : undefined;
  }
  const text = input.trim();
  if (text === "") return undefined;
  if (field.kind === "number") return Number.isNaN(Number(text)) ? text : Number(text);
  if (field.kind === "boolean") return text === "true";
  return text;
}
