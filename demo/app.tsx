/** What an app can change in the interface: `?app` in the address of the demo. */
import { Message, type FileStore, type Node, type Repository } from "@openeugenia/mood";
import { Graph, type Card, type CardParts, type MoodGraphProps } from "@openeugenia/mood/react";
import { Category, Flashcard, Knowledge, Quiz } from "../examples/eugenia/classes.ts";

/** Its answers under a flashcard, and an idea of a new one under a knowledge item. */
class AppGraph extends Graph {
  override contentsOf(node: Node) {
    if (node instanceof Flashcard) {
      const quizzes = this.repository
        .find(Quiz)
        .filter((q) => q.attributes.asks?.includes(node.id));
      const messages = quizzes.flatMap((quiz) => quiz.tree());
      return messages.filter((m) => m instanceof Message && m.author === "user");
    }
    if (!(node instanceof Knowledge)) return super.contentsOf(node);
    const idea = { name: "idea", title: `What about ${node.title}?`, kind: "Idea" };
    return [...super.contentsOf(node), idea];
  }
}

export function app(repository: Repository, store: FileStore): Partial<MoodGraphProps> {
  let saved = 0;
  const customize = (card: Card): CardParts | undefined => {
    const { node, extra } = card;
    if (extra)
      return {
        body: <p>It is not in the repository yet.</p>,
        field: null,
      };
    if (card.kind === "node" && node instanceof Category)
      return {
        kind: "Subject",
        summary: `${saved} change(s)`,
        field: { hint: "Write to the app", say: (message) => `The app received: ${message}` },
        commands: () => ({
          count: {
            description: "Count its nodes",
            text: "what",
            suits: (_, text) => (text.length > 20 ? "Count its words" : undefined),
            saves: true,
            run: (_, { input }) => `${input.split(" ").length} word(s)`,
          },
          remove: null,
        }),
      };
    return undefined;
  };
  return {
    makeGraph: (r) => new AppGraph(r),
    customize,
    // It writes the files itself, then the repository reads them again.
    apply: async (change) => {
      for (const done of await repository.preview(change)) {
        if (done.op === "write") await store.write(done.path, done.text);
        else if (done.op === "move") await store.move(done.from, done.to);
        else await store.remove(done.path);
      }
      saved++;
      await repository.refresh();
    },
  };
}
