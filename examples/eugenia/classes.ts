/**
 * The four classes that Eugenia adds to those of MooD. The rest of Eugenia (mastery, review of
 * quizzes, extraction of knowledge) is not in this example.
 */
import { z } from "zod";
import {
  Discussion,
  idOf,
  Message,
  Node,
  Reference,
  type Commands,
  type NodeClass,
  type Style,
} from "@openeugenia/mood";

/** A question and its answer, to test the knowledge item that contains it. */
export class Flashcard extends Node {
  static override type = "flashcard";
  /** It repeats the knowledge item that contains it. */
  static override searched = false;
  static override children: NodeClass[] = [];
  static override style: Style = {
    color: "light-dark(#1baf7a, #199e70)",
    shape: "slip",
    field: "Your answer",
  };
  static override template = "## Question\n\n\n\n## Expected answer\n";
  static override commands: Commands<Flashcard> = {
    reveal: { description: "Show the expected answer", run: (card) => card.expected_answer },
  };

  /** Its title, or else its question. */
  override get title(): string {
    return this.attributes.title || this.question || super.title;
  }

  get question(): string {
    return section(this.content, "Question");
  }

  get expected_answer(): string {
    return section(this.content, "Expected answer");
  }

  /** A message answers the question. The discussion keeps it, beside the expected answer. */
  override say(message: string): Message {
    const { title, question, expected_answer } = this;
    const repository = this.attached();
    const quiz = repository.add(
      Quiz,
      { title, about: this.id, asks: [this.id] },
      { folder: repository.discussionsFolder },
    );
    const asked = quiz.add(Message, { author: "ai" }, { content: question });
    const expected = `The expected answer is: ${expected_answer}`;
    return asked.reply(message).reply(expected, { author: "ai", based_on: [this] });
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
  static override style: Style = {
    color: "light-dark(#eb6834, #d95926)",
    label: "Knowledge item",
  };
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
  static override style: Style = {
    color: "light-dark(#2a78d6, #3987e5)",
    shape: "folder",
    plural: "Categories",
  };
  static override described_from = "children" as const;
}

/** A discussion in which Eugenia asks the questions of flashcards. */
export class Quiz extends Discussion {
  static override type = "quiz";
  static override style: Style = { plural: "Quizzes" };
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
