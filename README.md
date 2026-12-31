# MooD: Markdown Object-Oriented Design

MooD is a step towards web3: it brings structure and modularity to a web shaped by AI and semantics. By web3 we mean a decentralized and semantic web, where people keep their own data as typed, linked nodes. No blockchain is involved.

People stay in control, from the governance of their data (local-first) to the choice of the AI models they use.

The idea fits in one sentence: **a Markdown file is an object**. It has a class, attributes, methods and links to other objects, and it stays readable and editable in any text editor.

```markdown
---
id: 01M6DP0H707WPFZNQATGBZG5SB
type: knowledge
title: Lilith
visibility: public
tags: [mythology]
---

**Lilith** is a female demon of Jewish tradition, inspired by a deity of Mesopotamian origin.
```

Note-taking tools already cover part of this: Obsidian has YAML properties and links, and Dendron has a hierarchy of notes with schemas. MooD combines three things on top: inheritance between classes, methods attached to nodes, and nodes imported from one repository into another.

**Status:** this document is the specification of MooD, and what it describes is implemented: the [core library](#using-the-library), which reads, checks, changes and writes the nodes of a repository, the [shared classes](#library-and-references), which index references and transcribe recordings, the [search](#search), which finds nodes and answers questions from them, the [interface](#the-interface), and the [imports](#modularity) from other repositories. The package is not on npm yet.

The [page of the project](https://openeugenia.github.io/MooD/) shows the classes of an example beside its folders and its files, then the interface on another one: a change of a card appears in its file, and the other way round.

[Eugenia](https://github.com/openEugenia/eugenia), a personal knowledge wiki on git, is built on MooD: each of its wikis is a MooD repository. It is the [most complete example](#eugenia-a-personal-knowledge-wiki) below.

## Core classes: Node, Discussion and Message

Everything in MooD is a `Node`, and every node can be discussed. These three classes are therefore built in, and every other class starts from them.

```mermaid
classDiagram
    class Node{
        String id
        String type
        String title
        String content
        String description
        String[] tags
        Visibility visibility
        Node[] relative_nodes
        float[] embedding
        date created_at
        date modified_at
        Style style$

        move(parent)
        say(message)
        discuss(message)
        search(query, options)
        infer_title()
        infer_category(scope)
        infer_description()
        find_references(scope)
        find_contradictions(scope)
    }

    class Message{
        Role author
        Node[] based_on

        answer(options)
    }

    Node <|-- Discussion
    Node <|-- Message
    Discussion --> Node : about
    Discussion *-- Message
    Message *-- Message : replies
```

### Node

`Node` plays the role of the `Object` class: the simplest object, which all the others inherit from.

- **`id`** never changes. The title and the folder can change without breaking references, which use the identifier.
- **`say(message)`** does what is most natural for the class when someone writes on a node. By default, it starts a discussion, like `discuss(message)`.
- **`style`** belongs to the class, not to each node (the `$` marks a class attribute). All the nodes of a class look alike, and content stays separate from presentation.
- **`description`, `embedding`** and part of `relative_nodes` are **derived**: they can be computed again from the rest. Each one is stored with what tells whether it is up to date: the model that produced it, the date, and a fingerprint of the text it was made from.

**Every node can be read as a `Node`.** A tool that does not know the class `Author` still shows its title and content, and keeps the attributes it does not understand.

### Discussion and Message

A discussion is about a node, and it is a **tree of messages**. Each message contains its replies, so a discussion can branch: two questions about the same answer, or two answers to the same question.

```
discussions/
  lilith-and-the-black-moon/
    index.md              the discussion: its title, and the node it is about
    1/
      index.md            "What is the link between Lilith and the Black Moon?"
      1/
        index.md          an answer
        1/
          index.md        a reply to this answer
      2/
        index.md          another answer to the same question: a second branch
```

The folder of a message is only a number, because each reply adds a level and some systems limit the length of paths (260 characters by default on Windows). The date and the author are in the frontmatter.

A message is a node like any other: it can be linked to, described or discussed. Its author is either the user or the AI. An answer from the AI lists the nodes it relies on in `based_on`.

## Tree and graph

### The tree: from global to detailed

The top of the tree holds the most global information, and the bottom holds the most detailed. Readers start from an overview and go down for more and more precise details.

A parent often describes its children, but **this depends on the class of the node**. In Eugenia:

- a `Category` sums up what it contains, so its description is derived from its children;
- a `Knowledge` item does not sum up the flashcards that test it, so its description comes from its own content.

The same goes for keeping descriptions up to date. When a child changes, the description of a `Category` may become wrong, so MooD keeps the fingerprint of each child at the time of writing. If one differs, the description is stale, and so are those of the categories above it. They are written again from the bottom of the tree up. A `Knowledge` item is not affected when its flashcards change.

### The graph: three kinds of links

Nodes can also be linked across the tree. The tree is explicit: it is what people see and browse. The graph is implicit: it follows from the content of the nodes.

| Link | Where it is | Who creates it |
|---|---|---|
| Containment (parent, child) | the folders | the user |
| Reference | an identifier in the frontmatter, or a relative Markdown link | the user, or the AI as a proposal |
| Closeness in meaning | computed from the embeddings | the program |

A node has one main parent, which gives its place in the tree. If it naturally belongs to several places, the others refer to it.

### Search

Search is hybrid. Users choose which kinds of search to run, alone or together:

| Search | How it works | Works best for |
|---|---|---|
| By reading the tree | the AI reads the descriptions of a level, chooses the relevant branches and goes down | broad questions, and long documents that a small model cannot read whole |
| By meaning | the query is compared with the embeddings of the nodes | ideas worded differently |
| By keywords | the words of the query are looked up in the text | names and exact terms |

They make up for each other's weaknesses. Reading the tree misses a whole branch when a description leaves out a topic, whereas the other two reach a node wherever it is.

When several searches run together, the first two give a common ranking, in which a node found by both comes first. The AI then judges the best of these nodes while it reads the tree, and what it keeps goes to the top of the results.

- **Reading the tree costs requests to the AI**, one for every 50 nodes of each level that is opened. Their number is limited, to 12 by default.
- **Searching by meaning needs an embedding for each node.** The app decides when to compute them, since their text is sent to a model. A node without an embedding is not found by meaning.
- **A class can stay out of searches.** In Eugenia, a flashcard repeats the knowledge item that contains it, and the answers of a quiz may be wrong.
- **An app can show the nodes in another tree than the one of the folders.** It then gives `places`, which says what is below and above each node. In Eugenia, a reference is searched with the category it is filed in.

An answer to a message uses the same search. The AI only receives the nodes that were found, and the program turns the ones it cites into links and lists them in `based_on`. If none of them holds the answer, the AI has to say so.

### What the AI may read

**By default, the AI reads the current tree: the node a method is called on, and everything below it.** In a discussion, this is the tree of the node being discussed, plus the messages that lead to the current one.

**The user can change this scope**, to a smaller branch, another one or the whole repository. For example, `infer_category(scope)` needs the tree of categories to choose from. The user is then responsible for what the AI reads there.

## Classes

### Two hierarchies

| | Hierarchy of classes | Hierarchy of nodes |
|---|---|---|
| Relation | "is a" | "contains" |
| Example | a book **is a** reference | a library **contains** a book |
| In UML | `Reference <\|-- Book` | `Library *-- Book` |
| Passes down | attributes, methods and rules | values, such as the visibility |
| Visible in the folders | no | yes |

A node inherits from both sides. Its class says that it **has** a visibility, and its parent in the tree gives the default **value**.

### Writing a class

A class is a TypeScript class. [Zod](https://zod.dev) describes its attributes, and TypeScript implements its methods. Inheritance, overriding and `super` are those of the language.

```ts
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
```

`children` lists the classes of the nodes it can contain, and their subclasses are accepted too. An attribute that refers to another node uses `idOf`, as in `references: z.array(idOf(Reference))`, so that validation can check that the node exists and has the right class. `order_by` names the attribute that orders the nodes of the class among their siblings. Without it, they follow the order of their folder names. `searched = false` leaves the nodes of the class out of searches, with everything they contain.

**Classes are installed as packages when the app is built, and are never loaded from a repository.** An app such as Eugenia opens anyone's repository and holds access tokens and AI keys, which code found in a repository could steal. People who write their own classes therefore deploy their own app.

**When to create a subclass:** only when it adds an attribute, a method or a rule. Otherwise, an attribute such as `kind` is enough.

**When a class changes**, its `version` goes up, and its `migrate()` method converts the existing nodes. They are converted when they are read, and their files are only rewritten when the user asks for it.

### Methods

A method is either a computation or a request to an AI:

| | Run by | Examples |
|---|---|---|
| Computation | the program, always with the same result | `move`, finding backlinks, validation |
| Request to an AI | a model chosen by the user | `infer_title`, `infer_category`, `infer_description`, `find_references`, `find_contradictions`, `answer` |

By convention, `infer_*` works out the value of an attribute, and `find_*` looks for other nodes.

A request to an AI has a **prompt**, an **output format** that the program checks before using the answer, and a **fallback** for when no model is available. Three requests have no fallback, and report an error without a model: transcribing a recording, answering a message, and looking for contradictions, where an empty result would wrongly mean that there are none.

What a method may write depends on what it produces. A derived attribute can be saved directly, since it can be computed again. New content is only **proposed**: the user decides whether to add it.

### Commands and style

A class says how the interface shows its nodes, and which methods it offers behind `/`:

```ts
import { Node, type Commands, type Style } from "@openeugenia/mood";

export class Poem extends Node {
  static override type = "poem";
  static override style: Style = { color: "#7c5cd6", shape: "sheet" };
  static override commands: Commands<Poem> = {
    count_lines: { description: "Count its lines", run: (poem) => `${poem.count_lines()} lines` },
  };

  count_lines() {
    return this.content.split("\n").length;
  }
}
```

- **A subclass inherits both**, and only gives what it changes. A class without a color gets one from the interface.
- **`shape`** is `card`, `folder`, `slip`, `sheet`, `part` or `bubble`. `label` and `plural` replace the name of the class on the cards, and `field` is the hint in the field, such as “Your answer”.
- **A command may need something after its name**: a text, with `text: "new title"`, or a node to choose, with `choice: "new parent"` and `choices`. `confirm` asks a question first, and `available` tells when the command makes sense.
- **The result of a command is shown**: a node becomes the active card, several nodes are listed, and a sentence is displayed.
- **`template`** is the text proposed for a new node, such as the two sections of a flashcard.

## Using the library

The library opens a repository, checks it, changes it and writes the result.

```ts
import { Library, Reference, Repository } from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { Author } from "./classes.ts";

const repository = await Repository.open(folder("path/to/repository"), { classes: [Author] });

// Attributes, places in the tree, identifiers, links, and the rules of each class
for (const problem of repository.validate()) console.log(problem.path, problem.message);

for (const author of repository.find(Author)) author.update({ affiliation: "Another university" });

for (const library of repository.find(Library)) {
  const article = library.add(Reference, { title: "The Black Moon", kind: "article" });
  article.discuss("Which sources does this article rely on?");
}

console.log(repository.changes); // What save() is about to write
await repository.save();
```

A new repository starts with its root. In the same way, a folder that only groups nodes can become one of them, which then contains the others:

```ts
const repository = await Repository.open(folder("path/to/new-repository"), { classes: [Author] });
repository.create(Author, { title: "Jane Doe", firstname: "Jane", lastname: "Doe" }, { at: "" });
await repository.save();
```

The models are given when the repository is opened: one answers prompts, one computes embeddings and one transcribes recordings. Each is optional, and each can come from a different provider:

```ts
import { Recording, Reference, Repository, type DerivedStatus } from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { aiOf, createProvider, embedderOf, transcriberOf } from "@openeugenia/mood/providers";

// The API of Mistral is compatible with the one of OpenAI
const mistral = (model: string) =>
  createProvider({
    kind: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    apiKey: process.env.MISTRAL_API_KEY ?? "",
    model,
  });

const repository = await Repository.open(folder("path/to/repository"), {
  ai: aiOf(createProvider({ kind: "ollama", model: "a-local-model" })),
  embedder: embedderOf(mistral("mistral-embed")),
  transcriber: transcriberOf(mistral("voxtral-mini-latest")),
});

const isToDo = (status: DerivedStatus) => status === "missing" || status === "stale";

for (const recording of repository.find(Recording))
  if (isToDo(await recording.transcription_status())) await recording.build_transcription();

for (const reference of repository.find(Reference))
  if (isToDo(await reference.tree_index_status())) await reference.make_tree_index();

await repository.embed(); // Only the embeddings that are missing or stale
await repository.save();
```

- **`kind`** is `anthropic` for Claude, `ollama` for a model that runs on the computer, or `openai` for OpenAI and every service with a compatible API. Claude needs the package `@anthropic-ai/sdk`, which is loaded when it is first used.
- **Another provider only needs a small object** with the name of its `model` and one function: `generate` returns a value that follows a JSON Schema, `embed` a vector for each text, and `transcribe` the text of a file.
- **`selectProvider()` keeps private content on a local model** when the user asks for it.

Once the repository is open, any node can be searched, and any message answered:

```ts
import { Library, type Repository } from "@openeugenia/mood";

export async function ask(repository: Repository) {
  // Every search whose model is given, in the whole repository
  for (const { node, found_by } of await repository.search("the origins of Lilith"))
    console.log(node.title, node.path, found_by);

  for (const library of repository.find(Library)) {
    // The searches and the scope can be chosen
    await library.search("Lilith", { kinds: ["keywords"], limit: 5 });

    // By default, the answer comes from the tree of the node being discussed
    const question = library.discuss("Where does Lilith come from?");
    const answer = await question.answer({ scope: repository });
    console.log(answer.content, answer.attributes.based_on);
  }
}
```

- **Changes stay in memory until `save()`**, which only writes the files that differ. It keeps the order of the keys, the comments, and the keys that the class does not know. Nothing is written if one of these files was changed by another program in the meantime.
- **`save()` writes files, and does not commit them.** The user or the app decides when to commit. What changes while the files are being written is left for the next call.
- **`subscribe()` tells when something has changed**, for an interface that shows the nodes.
- **The main package does not depend on Node.js**, so it also works in a browser. `folder()` reads a folder on disk; another kind of storage only has to implement the `FileStore` interface.
- **Without a model, the fallbacks answer.** If a model fails or breaks the output format, the method throws an error instead of using the fallback.
- **Attributes and methods of nodes are in snake_case**, like the keys of the frontmatter and the `/` commands. The rest of the library is in camelCase.

The public part of a repository is computed from its public nodes, and written wherever the app wants:

```ts
import type { FileStore, Repository } from "@openeugenia/mood";

type Copy = (path: string) => Promise<void>;

export async function publish(repository: Repository, target: FileStore, copy: Copy) {
  const { files, problems } = await repository.publication();
  for (const { level, path, message } of problems) console.log(level, path, message);

  // If a problem is an error, there are no files. A file without a text is copied as it is
  for (const { path, text } of files)
    await (text === undefined ? copy(path) : target.write(path, text));
}
```

An app that keeps the files itself, and calls the models with its own code, only gives MooD the results:

```ts
import { Category } from "./classes.ts";
import { Reference, Repository, type FileStore } from "@openeugenia/mood";

export async function update(store: FileStore) {
  const repository = await Repository.open(store, { classes: [Category] });

  for (const category of repository.find(Category)) {
    await category.write_description("Written by the user.", { locked: true });
    if (category.visibility === "public")
      await category.write_description("For everyone.", { audience: "public", model: "a-model" });
  }
  for (const reference of repository.find(Reference))
    await reference.write_tree_index(
      { title: reference.title, description: "What it says.", children: [] },
      { model: "a-model", text: reference.indexed_text },
    );

  const { changes } = repository; // To write in the storage of the app
  await repository.refresh({ discard: true }); // Reads what changed in the store
  return changes;
}
```

- **`refresh()` follows a store that other programs change.** The changes that are not saved are kept, unless `discard` is true. If the store gives a `stamp()` for each file, such as its SHA in git, only the files that changed are read again.
- **A locked description is always up to date**: it stays as it was written, whatever changes below it.
- **`text` is what the model has read.** If the reference changed in the meantime, its new index is stale.
- **`@openeugenia/mood/text`** gives the functions on paths, links and identifiers, for the app's own files.

The [`examples/`](examples) folder contains the classes and a small repository for two of the examples below: the author, and Eugenia.

To work on the library:

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm build
pnpm demo      # The interface, on the repositories of examples/
pnpm page      # The pages of the project, from page/ (pnpm page:diagram draws their diagram again)
pnpm test:e2e  # The interface and the page, tested in a browser
```

### Benchmark

The benchmark compares the searches, alone and together, on [25 questions](benchmark/questions.yaml) about [an imaginary island](benchmark/corpus.md). Since the island does not exist, a model cannot answer from what it already knows. For each combination, the report gives the share of the right nodes that were found, the share of right answers, and the number of tokens that the models read.

Results on 30 December 2026, with `mistral-small-latest` and `mistral-embed`:

| Search | Nodes found | Right answers | Tokens read per question |
|---|--:|--:|--:|
| Keywords | 61% | 61% | 327 |
| Meaning | 93% | 88% | 436 |
| Tree | 55% | 57% | 1,630 |
| Keywords + meaning | 85% | 82% | 430 |
| Keywords + tree | 98% | 93% | 1,758 |
| Meaning + tree | 100% | 93% | 2,328 |
| All three | 100% | 93% | 2,329 |

- **By meaning alone is the best value**: nearly the best answers, for a quarter of the tokens of the best combinations, or less.
- **Reading the tree completes another search, but does not replace one.** Alone, it misses the branches whose description does not mention the subject. With another search, the AI starts from good candidates and finds almost everything.
- **Keywords depend on the words of the question.** They find everything when the question uses those of the notes, a third when it uses others, and nothing when it is in another language.

These figures give an order of magnitude. Each search was run once, one question counts for 4 points, and the corpus only has 63 short notes. The descriptions of its categories were written by hand and are brief: more detailed ones, written by an AI, could help the search that reads the tree. The prompt for answers was slightly changed after this measure; the search by meaning, measured again, gave the same scores.

To run the benchmark, give models behind an API compatible with the one of OpenAI (Mistral, Ollama, vLLM and others). It sends about 600 requests. Without a model, only the search by keywords runs.

```sh
MOOD_API_URL=http://localhost:11434/v1 MOOD_MODEL=… MOOD_EMBEDDING_MODEL=… pnpm benchmark
```

The key of an online service goes in `MOOD_API_KEY`, and `MOOD_SEARCHES=meaning,keywords+tree` only measures these two combinations. The same measures can be run on another repository, with other questions, by calling `runBenchmark` from `@openeugenia/mood/benchmark`.

## Files and git

The hierarchy of nodes is a hierarchy of Markdown files in a git repository, which keeps the history of every change. The local repository is the reference, and a forge such as GitHub is only a way to synchronize and publish it.

A class diagram translates into files with fixed rules:

| In the model | In the repository |
|---|---|
| Node | a folder containing an `index.md` |
| Class of the node | the `type` key of the frontmatter |
| Short attribute | a key of the frontmatter |
| `content` | the body of the Markdown file |
| Heavy or derived attribute | a file or folder whose name starts with `_`, such as `_embedding.json` |
| Composition `*--` | a subfolder |
| Association `-->` | the identifier of the target in the frontmatter, or a relative link in the body |
| Inheritance `<\|--` | nothing: it is in the code of the class |

- **A node is contained in a single parent**, since a folder has a single location. When several nodes share an object, one contains it and the others refer to it.
- **Names starting with `_` are reserved.** They hold an attribute of the node, or a fully derived subtree. A folder without an `index.md` only groups nodes and is not one itself.
- **`_index/` is such a subtree.** The folders it contains are nodes like the others, which can be linked to and discussed. Its own `index.md` is not a node: it is the summary of the whole. Since a program writes this folder, changes made there by hand are lost the next time.
- **Moving or renaming a node** rewrites the relative links that point to it, in the same commit. References by identifier do not change.

### Visibility

A node is private by default. Since git cannot make part of a repository private, there are two repositories: a private one that holds everything, and a public one generated from the public nodes.

**A derived attribute takes the most restrictive visibility of the nodes it comes from.** The description of a public category that has private children is therefore private. A public description is written separately, from the public children only.

**A publication only holds what everyone may read:**

- **Public nodes, with their attached files.** A node is public if every node that contains it is public too. Classes that only group nodes, such as `Library`, set `only_groups = true`: a private library can contain public references.
- **Nothing that leads to a private node.** Links to it become plain text, and the attributes that name it are left out.
- **Never what a class declares `personal`**, such as the `file` of a reference, which is often the user's own copy. Embeddings are not published either.
- **The record of a private node that a public one cites**, if its class has one. `record` lists the attributes it is made of: for a reference, its title, kind, authors, date and address, but neither its text nor its sections.

Some mistakes would publish something private, or lose something public: a public node inside a private one, a public description made from private nodes, a file that cannot be read. In that case nothing is published, and the problems are reported.

## Modularity

A repository that describes an author can be used by another one that describes a conference. The nodes are **copied**, with a link to their source, so they stay readable offline and even if the original repository disappears.

```yaml
---
id: 01JD3R4V7Q8M2N5X6Y9Z0A1B2C
type: author
title: Jane Doe
imported_from:
  repo: https://github.com/jane-doe/site
  path: index.md
  commit: 8f3c2d1
  sha: a2d07f6        # fingerprint of the source file when it was copied
  copy: 5c1e9b4       # fingerprint of the copy, which tells whether it was changed here
---
```

**An import brings nodes, and the user's own classes give them their schema and methods.** These are usually the same classes as in the source repository: both sides install the same package, which is what makes nodes reusable from one repository to another.

If the user's class is different, the copy is checked against that class, and any mismatch is reported. If the user has no such class, the copy is read as a `Node`.

```ts
import { Repository, type ImportSource } from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { Author } from "./classes.ts";

const repository = await Repository.open(folder("path/to/conference"), { classes: [Author] });

// The address is kept in the copies; the files come from anywhere: a clone, an API, a website
const site: ImportSource = {
  repo: "https://github.com/jane-doe/site",
  commit: "8f3c2d1",
  store: folder("path/to/a/clone/of/site"),
};
const { node, problems } = await repository.import(site, "index.md", { folder: "authors" });
console.log(node.path, problems); // authors/jane-doe, and what the class does not accept
await repository.save();
```

**What is copied:**

- **The node and everything it contains**, with the files that it names, its description and its index. Its discussions stay in their repository, and embeddings are computed again, since those of two models cannot be compared.
- **Its identifier.** Nodes that are imported one after the other are therefore still linked, and none is imported twice: importing a node again only brings what it has gained since.
- **Nothing that leads nowhere.** Links to nodes that are neither copied nor already here become text, and the attributes that name them are left out. With `cited`, the app gives a place to these nodes instead: a reference that a presentation cites goes into the library.
- **Not its visibility.** A copy is as public as the place where the user puts it, and a private node stays private.

### Updates

The app gives the current state of the sources, and MooD compares the fingerprints:

| Source | Local copy | Action |
|---|---|---|
| unchanged | changed or not | none |
| changed | unchanged | offer the update to the user |
| changed | changed | show both versions and let the user choose |
| not found | changed or not | keep the copy and report that the source is gone |

```ts
import { Repository, type ImportSource } from "@openeugenia/mood";

async function update(
  repository: Repository,
  open: (repo: string) => Promise<ImportSource | undefined>, // undefined: it is gone
  choose: (mine: string, theirs: string) => Promise<"mine" | "theirs">,
) {
  for (const { node, status, source, theirs } of await repository.checkImports(open)) {
    if (!source || !theirs || (status !== "update" && status !== "conflict")) continue;
    const choice =
      status === "conflict" ? await choose(node.toString(), theirs.toString()) : "theirs";
    if (choice === "theirs") await repository.updateImport(node, source);
    else await repository.keepImport(node, source); // only its next change will be offered
  }
  await repository.save();
}
```

- **What the user does with a copy is not a change of the copy.** Moving, ordering or publishing it does not prevent updates, and an update leaves it where it is. A class adds its own attributes to this list with `local`: in Eugenia, the category that a reference is filed in.
- **A source that cannot be read is not a source that is gone.** Without a network, the status is `unknown`.
- **New nodes in the source are listed** in `added`, and are only brought by importing their parent again.

This check is cheap if each repository publishes the list of its files with their fingerprints. Eugenia's public repositories do, in `.notes/index.json`, with the texts of their nodes.

## The interface

MooD includes an interface, taken from Eugenia's: **a single graph from which everything is done**. It is drawn from the classes alone, so a new class gets its card, its children and its commands without any interface code.

It is a React component, which fills the element that contains it:

```tsx
import { Repository } from "@openeugenia/mood";
import { MoodGraph } from "@openeugenia/mood/react";
import "@openeugenia/mood/react/graph.css";

export const App = ({ repository }: { repository: Repository }) => (
  <MoodGraph repository={repository} name="My wiki" />
);
```

`react`, `react-dom`, `@xyflow/react`, `react-markdown` and `remark-gfm` are only needed for this component. An app can change what it needs to, and leave the rest:

| Property | What the app decides |
|---|---|
| `editable` | `false` makes it read-only |
| `address`, `onNavigate` | keeps the active card in the address of the app |
| `customize` | what a card shows, what a message does there, and its commands |
| `makeGraph` | which cards there are: a subclass of `Graph` places nodes elsewhere, or adds cards that are not nodes |
| `apply` | how a change is saved, for an app that does not write files (see `Repository.preview()`) |
| `renderPage`, `menu`, `renderMenu` | the page of a node, and the menu |
| `covered` | whether a window of the app is open over the graph |

Eugenia uses them to show its flashcards, the answers given to them and the knowledge to extract from a reference. The colors of the interface follow those of the openEugenia charter when the page defines them, and can be changed with the `--mood-*` variables of the class `.mood`.

### What is on the screen

The graph shows the surroundings of one node, the **active card**: the branch that leads to it, its siblings and its children.

```
                                                      ┌──────────────────┐
                                                   ┌──│ References (2)   │  folded group
                              ┌─────────────────┐  │  └──────────────────┘
                              │ Philosophy      │  │  ┌──────────────────┐
                              └─────────────────┘  ├──│ Astronomy        │
┌───────────┐                 ┌─────────────────┐  │  └──────────────────┘
│ My wiki   │─────────────────│ SCIENCE         │──┤
└───────────┘                 │ description     │  │  ┌──────────────────┐
                              │ > write, or /   │  ├──│ Physics          │
                              └─────────────────┘  │  └──────────────────┘
                              ┌─────────────────┐  │  ┌──────────────────┐
                              │ Technology      │  └──│ Discussions (4)  │  folded group
                              └─────────────────┘     └──────────────────┘

  branch from the root        active card, siblings   children
```

- **The tree reads from left to right.** The branch of the active card lies on one straight line, with its siblings above and below.
- **The active card is centered, at its real size.** The others move around it in a short animation, and show how many children they hide.
- **References and discussions are folded** into two groups, above and below the children. Each shows its number of nodes, and unfolds when it becomes active. The first one holds the nodes that this one refers to, and the references that refer to it.
- **References of several classes are grouped by class.** Those of an author can be “Articles”, “Talks” and “Interviews”: each of these groups shows its number of nodes, and unfolds in the same way. The page of a node lists the nodes linked to it in these groups too.
- **A node opened from the references of another one is shown there with all it contains**, so that going back to the left returns to where the user came from.
- **The layout is computed.** Users never have to arrange the cards themselves.
- **Each class has its own color and card shape**, from its `style`. Discussions stay grey, so that the content stands out.

A card shows only what matters: the title, the description, what the node contains, its visibility, and a field to write in. The rest is on the page of the node, which opens in a window over the graph: its text, its attributes, the nodes linked to it, and the problems to fix. The form that changes a node, or adds one, is also drawn from the attributes of its class.

### Moving around

The keyboard is enough to go anywhere, and a click on a card does the same. A double click opens its page.

| Key | Action |
|---|---|
| <kbd>←</kbd> | go to the parent |
| <kbd>→</kbd> | go to the children (the last one visited, or else the first) |
| <kbd>↑</kbd> <kbd>↓</kbd> | go to the previous or next sibling |
| <kbd>R</kbd> | unfold the references |
| <kbd>D</kbd> | unfold the discussions |
| <kbd>Enter</kbd> | write in the active card |
| <kbd>/</kbd> | list its commands |
| <kbd>Space</kbd> | open its page |
| <kbd>M</kbd> | open the menu: search, settings and everything else |
| <kbd>Esc</kbd> | go back to the graph, or stop the AI while it writes |

The active card is part of the address of the page, so any view can be shared or bookmarked. Moving around replaces the address. Opening a page or following a link adds a step to the history, so the Back button undoes it.

### Everything is a discussion

Every card has a field to leave a prompt or ask for an action.

- **Typing `/`** lists the methods of the node, and the nodes that can be added to it: `/category Astronomy` creates a category.
- **Typing a message** does what is most natural for the class. In Eugenia, it starts a discussion on a category, answers the question of a flashcard, or replies to a message.

The answer of the AI appears in a new card under the message as it is being written. The discussion grows in the same tree as the rest, and is browsed with the same keys.

- **Each action is saved at once** in the files of the repository. Committing them is still up to the user or the app.
- **The menu sets what the AI may read**, and the kinds of search. It goes back to the current tree when the page is opened again, so that nobody shares a whole repository by oversight.
- **A picture from another site is shown as a link.** Loading it would tell that site who reads the page, and an answer written by an AI could use the address of a picture to send out what it has read.

## Examples

### Library and references

A `Library` contains `Reference` nodes. Both are shared classes: the author, the conference and Eugenia all use them.

```mermaid
classDiagram
    Node <|-- Library
    Node <|-- Reference
    Node <|-- Section
    Library *-- Reference
    Reference *-- Section
    Section *-- Section

    class Section {
        int order
    }

    class Reference {
        ReferenceKind kind
        String[] authors
        String published_at
        String url
        File file
        make_tree_index()
    }

    Reference <|-- Book
    class Book {
        String isbn
    }

    Reference <|-- Recording
    class Recording {
        build_transcription()
    }
```

- `Book` and `Recording` are subclasses because they add something: an ISBN, and a transcription for audio and video. Articles and websites add nothing, so they are references of a different `kind`.
- `make_tree_index()` turns the text of a reference into a tree of sections, from a global summary to the details. The result goes into its `_index/` folder, and the summary becomes the description of the reference.
- `build_transcription()` writes what is said in the attached file in `_transcription.md`. The transcription is then part of the text of the recording, which is indexed like any other reference.

**The index is made once, and then read many times.** Answering a question from the sections costs much less than reading a whole book again, and a small model is enough. Three rules make it reliable:

- **Only what the reference says is kept.** Models tend to complete a short text with what they remember of its subject. MooD drops a sentence when fewer than 40% of its meaningful words are in the reference, and a section when nothing is left of it. This check compares words, not meanings: it removes most additions, but not an error written with the words of the text.
- **A long reference is read in parts** of about 60,000 characters, three at a time. The model then gathers the topics of the parts. If the outline of a part is too long for one answer, the part is split in two.
- **An index that is made again keeps the identifiers** of the sections whose title and place have not changed, so the links and discussions about them still work. Sections written by hand, outside `_index/`, are never touched.

Without a model, the sections are made from the headings of the text. This never replaces an index written by a model.

### Author

```mermaid
classDiagram
    Node <|-- Author

    class Author{
        String firstname
        String lastname
        String affiliation
        full_name()
    }

    Author *-- Library
    Library *-- Reference
```

In the git repository:

```
index.md                     the author: attributes (frontmatter) and introduction (body)
_embedding.json              a derived attribute, too heavy for the frontmatter
library/
  index.md                   the library: the description of the whole
  _embedding.json
  article-on-lilith/
    index.md                 a reference (type: reference, kind: article)
    _embedding.json
    _index/                  the result of make_tree_index()
      index.md               the summary of the article
      origins/index.md       a section
      the-first-wife-of-adam/index.md
  discourse-on-the-method/
    index.md                 another reference (type: book)
```

### Conference

A conference brings together nodes from several places. It reuses `Author`, `Library` and `Reference`, and the authors can be imported from their own repositories.

```mermaid
classDiagram
    Conference *-- Author
    Conference *-- Participant
    Conference *-- Cycle
    Conference *-- Proceeding
    Conference *-- Library
    Cycle *-- Presentation
    Cycle *-- Debate
    Library *-- Reference

    Participant --> Author
    Presentation --> Participant
    Presentation --> Recording
    Debate --> Participant
    Debate --> Recording
    Cycle --> Reference
    Proceeding --> Cycle
    Proceeding --> Book

    Reference <|-- Book
    Reference <|-- Recording
```

- A participant can speak several times. The conference contains them once, and the presentations **refer** to them. The proceedings refer to the cycles in the same way.
- The recordings, the articles and the book of proceedings are all in the library of the conference.
- `Debate` is an exchange between participants during the conference. `Discussion` is the core class, and can be opened on any of these nodes.

```
index.md                     the conference
authors/
  jane-doe/index.md          the copy imported from Jane Doe's repository
participants/
  jane-doe/index.md          author: 01JD3R4V7Q8M2N5X6Y9Z0A1B2C
cycles/
  opening/
    index.md                 a cycle
    keynote/index.md         a presentation (its participants and recording, by identifier)
    round-table/index.md     a debate
proceedings/index.md         the proceedings (the cycles and the book, by identifier)
library/
  index.md
  keynote-video/index.md     type: recording
  proceedings-2027/index.md  type: book
```

### Eugenia, a personal knowledge wiki

[Eugenia](https://github.com/openEugenia/eugenia) helps people extract, structure and remember what they learn. They keep their data in their own git repositories, and are assisted by an AI of their choice: Mistral, Claude, an OpenAI-compatible server, or a local model with Ollama.

Eugenia only defines four classes, and adds a few attributes to `Reference`, `Discussion` and `Message`. The rest comes from the core and from the shared classes.

```mermaid
classDiagram
    Node <|-- Category
    Node <|-- Knowledge
    Node <|-- Flashcard
    Discussion <|-- Quiz

    class Knowledge{
        String statement
    }
    class Flashcard{
        String question
        String expected_answer
        mastery()
    }

    Category *-- Category
    Category *-- Knowledge
    Knowledge *-- Flashcard
    Library *-- Reference

    Knowledge --> Reference : references
    Reference --> Category : category
    Quiz --> Flashcard : asks
```

`mastery()` is a score between 0 and 1 that decreases over time. It is never stored: it is computed again from the answers given in the quizzes.

#### In the git repository

```
wiki/
  index.md                                the root category
  _summary.md                             its description, written by the AI
  _summary.public.md                      its description, from the public nodes only
  religion-and-beliefs/
    index.md                              a category
    lilith/
      index.md                            a knowledge item
      what-is-the-name-of-the-female/
        index.md                          a flashcard
library/
  index.md                                the library
  wikipedia-black-moon-lilith/
    index.md                              a reference, filed in the category Astronomy
    _index/
      index.md                            the summary of the reference
      the-name/index.md                   a section
discussions/
  lilith-and-the-black-moon/
    index.md                              a discussion about the knowledge item Lilith
    1/index.md                            its first message, which contains the replies
```

References and discussions appear in the graph next to the node they relate to, thanks to their identifiers: `category` for a reference, `about` for a discussion. Moving a category therefore changes neither its references nor its discussions.

#### Methods for each class

The same field behaves differently depending on the node, which is polymorphism at work. These are the commands of Eugenia:

| Class | A message | Its own commands |
|---|---|---|
| `Category` | starts a discussion | `/quiz`, `/category`, `/knowledge`, `/reference`, `/import`, `/import_wiki`, `/extract` |
| `Knowledge` | starts a discussion | `/quiz`, `/flashcard` |
| `Flashcard` | answers the question | `/reveal`, `/quiz`, `/discuss` |
| `Library` | searches it | `/reference`, `/import`, `/import_wiki` |
| `Reference` | starts a discussion | `/quiz`, `/review`, `/extract` |
| `Section` | starts a discussion | `/quiz`, `/review` |
| `Discussion`, `Message` | replies | `/extract`, and `/answer` on a message of the user |

A category, a knowledge item, a flashcard and a reference also share `/ask`, `/note`, `/edit`, `/move` and `/remove`. The last three are commands of `Node`, which Eugenia runs in its own way.

#### What still differs in the interface

Eugenia uses the files, the graph, the cards, the navigation and the imports described here. It differs on one point: its reference copy is on GitHub, with offline work, whereas in this document it is the local git repository.

## Roadmap

1. **Core library** (done): `Node`, `Discussion` and `Message`, with reading, writing and validating Markdown files.
2. **Shared classes** (done): `Library`, `Reference` and their subclasses, with the index of references and the transcription of recordings.
3. **Search** (done): the three kinds of search, and a benchmark that compares them, alone and combined, on the quality of the answers and the number of tokens read.
4. **Interface** (done): the graph, extracted from Eugenia as a component.
5. **Eugenia on MooD** (done): the wikis of Eugenia are MooD repositories, the existing ones are converted, and the parts that both projects share have moved to MooD.
6. **Imports** (done): nodes are copied from one repository to another, and the changes of their source are offered.
7. **Landing page** (done): the [page of the project](https://openeugenia.github.io/MooD/), in the `page/` folder, published with GitHub Pages.

Much of Eugenia has moved into MooD, which makes Eugenia simpler and the shared parts reusable:

| Part of Eugenia | Now in MooD | Stays in Eugenia |
|---|---|---|
| `packages/core` | pages, tree, links, identifiers, validation, embeddings, descriptions, discussions, index of references, publication, imports | mastery, conversion of the earlier formats |
| `packages/ai` | model providers, search, indexing of references | its own prompts: extraction of knowledge, categories, flashcards, evaluation of answers, descriptions, discussions |
| `packages/web` | the graph, its cards and its navigation | quizzes, dashboard, search page, import of files, access to GitHub |

## Perspectives

- **Semantic web.** Vocabularies such as [schema.org](https://schema.org) already define people, articles and events. A class could declare its equivalent (`Author` and `Person`, for example), so that its nodes can be exported as JSON-LD.
