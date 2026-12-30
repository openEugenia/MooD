/** Shared classes: a library, and the references it contains. */
import { z } from "zod";
import { Node, type NodeClass } from "./node.ts";

/** A document that nodes can cite. Its `kind` is enough when a subclass would add nothing. */
export class Reference extends Node {
  static override type = "reference";
  static override children: NodeClass[] = [];
  static override schema = Node.schema.extend({
    kind: z.enum(["article", "book", "website", "video", "audio", "document", "other"]).optional(),
    authors: z.array(z.string()).optional(),
    /** A date or a year, as free text. */
    published_at: z.string().optional(),
    url: z.url().optional(),
    /** Name of an attached file, beside the `index.md`. */
    file: z.string().optional(),
  });
  declare attributes: z.infer<typeof Reference.schema>;
}

export class Book extends Reference {
  static override type = "book";
  static override schema = Reference.schema.extend({
    isbn: z.string().optional(),
  });
  declare attributes: z.infer<typeof Book.schema>;
}

/** An audio or video recording. */
export class Recording extends Reference {
  static override type = "recording";
}

export class Library extends Node {
  static override type = "library";
  static override children: NodeClass[] = [Reference];
  static override described_from = "children" as const;
}
