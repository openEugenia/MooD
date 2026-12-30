/**
 * The four classes that Eugenia adds to those of MooD. The rest of Eugenia (mastery, review of
 * quizzes, extraction of knowledge) is not in this example.
 */
import { z } from "zod";
import { Discussion, idOf, Node, Reference, type NodeClass } from "@openeugenia/mood";

/** A question and its answer, to test the knowledge item that contains it. */
export class Flashcard extends Node {
  static override type = "flashcard";
  /** It repeats the knowledge item that contains it. */
  static override searched = false;
  static override children: NodeClass[] = [];

  get question(): string {
    return section(this.content, "Question");
  }

  get expected_answer(): string {
    return section(this.content, "Expected answer");
  }

  override rules(): string[] {
    return [
      ...super.rules(),
      ...(this.question ? [] : ["A flashcard has a “Question” section."]),
      ...(this.expected_answer ? [] : ["A flashcard has an “Expected answer” section."]),
    ];
  }
}

/** A simple and precise statement. Its description is the statement, not its flashcards. */
export class Knowledge extends Node {
  static override type = "knowledge";
  static override children: NodeClass[] = [Flashcard];
  static override schema = Node.schema.extend({
    references: z.array(idOf(Reference)).optional(),
  });
  declare attributes: z.infer<typeof Knowledge.schema>;

  get statement(): string {
    return this.content;
  }
}

/** A category sums up what it contains. */
export class Category extends Node {
  static override type = "category";
  static override children: NodeClass[] = [Category, Knowledge];
  static override described_from = "children" as const;
}

/** A discussion in which Eugenia asks the questions of flashcards. */
export class Quiz extends Discussion {
  static override type = "quiz";
  /** The answers of the user may be wrong. */
  static override searched = false;
  static override schema = Discussion.schema.extend({
    asks: z.array(idOf(Flashcard)).min(1),
  });
  declare attributes: z.infer<typeof Quiz.schema>;
}

export const classes = [Category, Knowledge, Flashcard, Quiz];

/** Text under a `## heading`, up to the next one. */
function section(markdown: string, heading: string): string {
  const parts = markdown.split(/^## +(.+?) *$/m);
  const at = parts.indexOf(heading);
  return at < 0 ? "" : (parts[at + 1] ?? "").trim();
}
