/** References between nodes: attributes that hold the identifier of another node. */
import { z } from "zod";
import type { NodeClass } from "./node.ts";

/** A class, or the type of a class that is not defined yet. */
type Target = NodeClass | string;

/** Class expected by each `idOf()` schema (a `Target`, too deep for the types of the registry). */
const targets = z.registry<{ target: unknown }>();

/**
 * Schema of the identifier of another node, which must be of the given class (or of one of its
 * subclasses). Give the type of the class when it is not defined yet, or is the current one.
 *
 * ```ts
 * references: z.array(idOf(Reference)).optional(),
 * parent_theory: idOf("theory").optional(),
 * ```
 */
export function idOf(target: Target): z.ZodString {
  const schema = z.string().min(1);
  targets.add(schema, { target });
  return schema;
}

/** The class expected by a schema made by `idOf()`. */
export const targetOf = (schema: z.core.$ZodType): Target | undefined =>
  targets.get(schema as z.ZodString)?.target as Target | undefined;

export interface NodeReference {
  /** Where the identifier is in the attributes: `["references", 0]`. */
  attribute: (string | number)[];
  id: string;
  /** Class the node must have. */
  target: NodeClass | string;
}

/** Lists the identifiers of other nodes held by `value`, as its schema describes them. */
export function listReferences(
  schema: z.core.$ZodType,
  value: unknown,
  attribute: (string | number)[] = [],
): NodeReference[] {
  if (value === undefined || value === null) return [];
  const target = targetOf(schema);
  if (target) return typeof value === "string" ? [{ attribute, id: value, target }] : [];
  const def = (schema as z.core.$ZodTypes)._zod.def;
  switch (def.type) {
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "nonoptional":
    case "readonly":
    case "catch":
      return listReferences(def.innerType, value, attribute);
    case "lazy":
      return listReferences(def.getter(), value, attribute);
    case "pipe":
      return listReferences(def.in, value, attribute);
    case "array":
      return Array.isArray(value)
        ? value.flatMap((item, i) => listReferences(def.element, item, [...attribute, i]))
        : [];
    case "object":
      return typeof value === "object"
        ? Object.entries(def.shape).flatMap(([key, inner]) =>
            listReferences(inner, (value as Record<string, unknown>)[key], [...attribute, key]),
          )
        : [];
    case "record":
      return typeof value === "object"
        ? Object.entries(value).flatMap(([key, item]) =>
            listReferences(def.valueType, item, [...attribute, key]),
          )
        : [];
    case "union": {
      const option = def.options.find((o) => z.safeParse(o, value).success);
      if (option) return listReferences(option, value, attribute);
      // A mistake elsewhere in the value does not hide the identifiers.
      for (const o of def.options) {
        const found = listReferences(o, value, attribute);
        if (found.length > 0) return found;
      }
      return [];
    }
    default:
      return [];
  }
}
