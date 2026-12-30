import { z } from "zod";
import { Library, Node } from "@openeugenia/mood";

export class Author extends Node {
  static override type = "author";
  static override children = [Library];

  // Attributes, with Zod
  static override schema = Node.schema.extend({
    firstname: z.string(),
    lastname: z.string(),
    affiliation: z.string().optional(),
  });
  declare attributes: z.infer<typeof Author.schema>;

  // Methods, in TypeScript
  full_name() {
    return `${this.attributes.firstname} ${this.attributes.lastname}`;
  }

  // Overrides the method of Node with a request to an AI
  override infer_description() {
    return this.ai({
      prompt: `Introduce ${this.full_name()} in two sentences, from: ${this.content}`,
      output: z.string().max(400),
      fallback: () => this.full_name(),
    });
  }
}
