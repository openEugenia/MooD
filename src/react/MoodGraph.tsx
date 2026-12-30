/**
 * The interface of a repository: a single graph from which everything is done, drawn from the
 * classes alone. See “The interface” in the README.
 */
import {
  Background,
  BackgroundVariant,
  getViewportForBounds,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
  type Edge,
  type NodeChange,
} from "@xyflow/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { runCommand, type CommandResult, type Found } from "../commands.ts";
import { actionsOf, needsForm, rootClasses, type Action } from "../graph/actions.ts";
import {
  draftedBy,
  draftUnder,
  Graph,
  neighbor,
  prefixOf,
  remember,
  type Card,
  type Direction,
  type Trail,
} from "../graph/graph.ts";
import { layoutTree, type Point, type Size } from "../graph/layout.ts";
import { labelOf } from "../graph/style.ts";
import { Message, Node, type NodeClass } from "../node.ts";
import type { Repository } from "../repository.ts";
import type { SearchOptions } from "../search/search.ts";
import { readAddress, useAddress, writeAddress, type Step, type WindowName } from "./address.ts";
import { cardLabel, CardView, type CardNode, type Task } from "./CardView.tsx";
import { MoodContext, useMood, type Asked, type Mood, type Reading } from "./context.ts";
import { Icon } from "./Icon.tsx";
import { FoundNodes, Menu } from "./Menu.tsx";
import { moveDuration, useMovingPositions } from "./motion.ts";
import { NodeForm } from "./NodeForm.tsx";
import { Page } from "./Page.tsx";
import { Confirm, Window } from "./Window.tsx";

export interface MoodGraphProps {
  repository: Repository;
  /** Name of the repository, for screen readers. */
  name?: string;
  /** The first active card, when the address gives none. */
  home?: Node;
  /** False: the user only reads. */
  editable?: boolean;
  /** Takes the keyboard when it appears (default). */
  autoFocus?: boolean;
  /**
   * What is on the screen, for an app that keeps it in its own address. By default, it is in the
   * part of the address of the page after `#/`.
   */
  address?: string;
  onNavigate?: (address: string, step: Step) => void;
  /** Something more in the active card of a node. */
  renderCard?: (node: Node) => ReactNode;
  /** The page of a node, instead of the one drawn from its class. */
  renderPage?: (node: Node) => ReactNode;
  /** Something more in the menu. */
  menu?: ReactNode;
}

export function MoodGraph(props: MoodGraphProps) {
  return (
    <ReactFlowProvider>
      <Screen {...props} />
    </ReactFlowProvider>
  );
}

interface Running extends Task {
  controller: AbortController;
}

/** A window that is not in the address. */
type Overlay =
  | { kind: "menu" }
  | { kind: "found"; title: string; found: readonly Found[] }
  | { kind: "confirm"; question: string; onAnswer: (yes: boolean) => void }
  | { kind: "add"; type: NodeClass; parent: Node | null; title: string };

const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};
const NODE_TYPES = { card: CardView };
const MIN_ZOOM = 0.1;

/** Size of a card until it is measured. */
const estimate = (card: Card, active: boolean): Size =>
  active ? { width: 352, height: 240 } : { width: card.kind === "group" ? 176 : 240, height: 80 };

function Screen({
  repository,
  name = "Graph",
  home,
  editable = true,
  autoFocus = true,
  address: givenAddress,
  onNavigate,
  renderCard,
  renderPage,
  menu,
}: MoodGraphProps) {
  const subscribe = useCallback((f: () => void) => repository.subscribe(f), [repository]);
  const getRevision = useCallback(() => repository.revision, [repository]);
  const revision = useSyncExternalStore(subscribe, getRevision, getRevision);
  // (The nodes change in place: `revision` tells when.)
  const graph = useMemo(() => new Graph(repository), [repository, revision]);

  const [address, navigate] = useAddress(givenAddress, onNavigate);
  const place = readAddress(address);
  const [trail, setTrail] = useState<Trail>(new Map());
  const [tasks, setTasks] = useState<ReadonlyMap<string, Running>>(new Map());
  const [reading, setReading] = useState<Reading>({ everything: false, kinds: null });
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [writing, setWriting] = useState(false);

  // -------------------------------------------------------------------------
  // What is on the screen
  // -------------------------------------------------------------------------

  /** The branch shown last: when its card disappears, the nearest one that is left is active. */
  const lastBranch = useRef<readonly string[]>([]);
  const view = useMemo(() => {
    const drafts = new Set([...tasks].filter(([, t]) => t.writes).map(([key]) => key));
    const show = (key: string) => graph.view(key, { drafts, trail });
    const start = home?.repository === repository ? graph.addressOf(home) : graph.roots()[0]?.key;
    for (const key of [place.card, ...lastBranch.current.toReversed(), start]) {
      const found = key === undefined ? null : show(key);
      if (found) return found;
    }
    return null;
  }, [graph, repository, place.card, tasks, trail, home]);
  const activeKey = view?.active.key;
  const cards = view?.cards ?? [];

  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(new Map());
  const positions = useMemo(() => {
    const expected = new Map(cards.map((c) => [c.key, estimate(c, c.key === activeKey)]));
    const sizeOf = (key: string): Size => sizes.get(key) ?? expected.get(key)!;
    return layoutTree(cards, sizeOf, { line: view?.line ?? [] });
  }, [view, sizes]);
  const jump = useRef(true);
  const shown = useMovingPositions(positions, jump);

  const data = useMemo(() => {
    const branch = new Set(view?.branch);
    return new Map(
      cards.map((card): [string, CardNode["data"]] => [
        card.key,
        {
          card,
          active: card.key === activeKey,
          branch: branch.has(card.key),
          task: tasks.get(card.kind === "draft" ? card.parent! : card.key),
          revision,
        },
      ]),
    );
  }, [view, tasks, revision]);
  const nodes = cards.map((card): CardNode => {
    const size = sizes.get(card.key);
    const active = card.key === activeKey;
    return {
      id: card.key,
      type: "card",
      position: shown.get(card.key) ?? positions.get(card.key) ?? { x: 0, y: 0 },
      data: data.get(card.key)!,
      selected: active,
      // Its list of commands goes over the other cards.
      zIndex: active ? 1000 : 0,
      ariaLabel: cardLabel(card),
      ...(active ? { domAttributes: { "aria-current": "true" } } : {}),
      ...(size ? { measured: size } : {}),
    };
  });
  const edges = useMemo(
    () =>
      cards
        .filter((c) => c.parent !== null)
        .map((c): Edge => ({
          id: `${c.parent} ${c.key}`,
          source: c.parent!,
          target: c.key,
          type: "smoothstep",
          selectable: false,
          focusable: false,
          className: view!.branch.includes(c.key) ? "is-branch" : "",
        })),
    [view],
  );

  const onNodesChange = useCallback((changes: NodeChange<CardNode>[]) => {
    setSizes((before) => {
      let after: Map<string, Size> | undefined;
      for (const change of changes) {
        if (change.type !== "dimensions" || !change.dimensions) continue;
        const width = Math.round(change.dimensions.width);
        const height = Math.round(change.dimensions.height);
        const old = (after ?? before).get(change.id);
        if (old?.width === width && old.height === height) continue;
        after ??= new Map(before);
        after.set(change.id, { width, height });
      }
      return after ?? before;
    });
  }, []);

  // -------------------------------------------------------------------------
  // The view follows the active card, until the user moves it
  // -------------------------------------------------------------------------

  const { setCenter, setViewport, zoomIn, zoomOut } = useReactFlow();
  const flow = useStoreApi();
  const following = useRef(true);
  const centered = useRef("");
  useEffect(() => {
    following.current = true;
    centered.current = "";
  }, [activeKey]);
  useEffect(() => {
    if (activeKey === undefined || !following.current) return;
    const at = positions.get(activeKey);
    const size = sizes.get(activeKey);
    if (!at || !size) return; // not measured yet
    const x = at.x + size.width / 2;
    const y = at.y + size.height / 2;
    if (centered.current === `${x} ${y}`) return;
    centered.current = `${x} ${y}`;
    const duration = jump.current ? 0 : moveDuration();
    jump.current = false;
    requestAnimationFrame(() => void setCenter(x, y, { zoom: 1, duration }));
  }, [positions, sizes, activeKey, setCenter]);

  const showAll = (): void => {
    following.current = false;
    const boxes = cards.flatMap((c) => {
      const at = positions.get(c.key);
      const size = sizes.get(c.key);
      return at && size ? [{ ...at, right: at.x + size.width, bottom: at.y + size.height }] : [];
    });
    if (boxes.length === 0) return;
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const box = {
      x,
      y,
      width: Math.max(...boxes.map((b) => b.right)) - x,
      height: Math.max(...boxes.map((b) => b.bottom)) - y,
    };
    const { width, height } = flow.getState();
    const viewport = getViewportForBounds(box, width, height, MIN_ZOOM, 1, 0.08);
    void setViewport(viewport, { duration: moveDuration() });
  };

  // -------------------------------------------------------------------------
  // Moving around
  // -------------------------------------------------------------------------

  const canvas = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const unsent = useRef(new Map<string, string>());
  const [restored, setRestored] = useState(0);
  const latest = useRef({ view, tasks, address });
  latest.current = { view, tasks, address };

  /** Card that takes the keys as soon as it is active, and visible: it is hidden until measured. */
  const awaited = useRef<string | null>(null);
  const tryFocus = useCallback((): void => {
    const key = latest.current.view?.active.key ?? "";
    if (awaited.current !== key || !canvas.current) return;
    const card = canvas.current.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(key)}"]`,
    );
    const target = key === "" ? canvas.current : card;
    target?.focus({ preventScroll: true });
    if (target && document.activeElement === target) awaited.current = null;
  }, []);
  /** Gives the keys to the active card. */
  const focusCard = useCallback(() => {
    awaited.current = latest.current.view?.active.key ?? "";
    tryFocus();
  }, [tryFocus]);
  useEffect(() => {
    // (The address may have led to another card than the one expected.)
    if (awaited.current !== null) awaited.current = activeKey ?? "";
  }, [activeKey]);
  useEffect(tryFocus, [activeKey, sizes, tryFocus]);
  const goTo = useCallback(
    (card: string, step: Step, window: WindowName | null = null) => {
      navigate(writeAddress({ card, window }), step);
      if (window) return;
      awaited.current = card;
      requestAnimationFrame(tryFocus);
    },
    [navigate, tryFocus],
  );
  const go = useCallback((key: string) => goTo(key, "move"), [goTo]);

  useEffect(() => {
    if (!view) return;
    lastBranch.current = view.branch;
    setTrail((before) => remember(before, view.branch));
  }, [view]);
  // The address says what is on the screen, also when it gave nothing or led nowhere.
  useEffect(() => {
    if (activeKey !== undefined && place.card !== activeKey)
      navigate(writeAddress({ card: activeKey, window: place.window }), "switch");
  }, [activeKey, place.card, place.window, navigate]);
  useEffect(() => {
    if (autoFocus && document.activeElement === document.body) focusCard();
  }, [autoFocus, focusCard]);
  // Leaving the graph stops what the AI is writing.
  useEffect(
    () => () => {
      for (const { controller } of latest.current.tasks.values()) controller.abort();
    },
    [repository],
  );

  // A window gives the keys back to the graph when it closes.
  const covered = place.window !== null || overlay !== null;
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (wasCovered.current && !covered) focusCard();
    wasCovered.current = covered;
  }, [covered, focusCard]);

  const openWindow = (window: WindowName): void => {
    if (activeKey !== undefined) goTo(activeKey, "open", window);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || !view) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as Element;
    if (target.closest("input, textarea, select")) return;
    const { key } = event;
    if ((key === "Enter" || key === " ") && target.closest("button, a, summary")) return;
    const group = { r: "references", d: "discussions" }[key.toLowerCase()];
    const focused = target.closest(".react-flow__node")?.getAttribute("data-id");
    if (ARROWS[key]) {
      const next = neighbor(view, ARROWS[key], trail);
      if (next) go(next.key);
      else focusCard();
    } else if (group) {
      const folded = cards.find((c) => c.parent === activeKey && c.group === group);
      if (folded) go(folded.key);
    } else if ((key === "Enter" || key === " ") && focused && focused !== activeKey) {
      go(focused); // reached with Tab
    } else if (key === "Enter" || key === "/") {
      const area = field.current;
      if (!area) return;
      area.focus({ preventScroll: true });
      // An empty field gets the `/`, and its list of commands.
      if (key === "/" && area.value === "") return;
    } else if (key === " ") {
      if (view.active.kind === "node") openWindow("page");
    } else if (key === "Escape") {
      mood.stop(view.active.key);
    } else if (key.toLowerCase() === "m") setOverlay({ kind: "menu" });
    else return;
    event.preventDefault();
  };

  // -------------------------------------------------------------------------
  // Acting on the nodes
  // -------------------------------------------------------------------------

  const tell = useCallback((cause: unknown) => {
    setNotice({ text: cause instanceof Error ? cause.message : String(cause), error: true });
  }, []);
  const change = useCallback(
    async (work: () => unknown): Promise<boolean> => {
      setNotice(null);
      try {
        await work();
        return true;
      } catch (cause) {
        tell(cause);
        return false;
      } finally {
        // What was done before a failure is kept too.
        if (editable) await repository.save().catch(tell);
      }
    },
    [repository, editable, tell],
  );

  /** The address of a node, seen from the same references as the card where it was asked. */
  const addressNear = useCallback(
    (node: Node, key: string): string => {
      const now = new Graph(repository);
      const own = now.addressOf(node);
      const near = prefixOf(key) + own;
      return now.branch(near) ? near : own;
    },
    [repository],
  );

  /** Runs something that takes time on a card, and shows its result unless the user has left. */
  const perform = useCallback(
    async (
      on: Asked,
      { name, writes = false }: { name: string; writes?: boolean },
      work: (call: { signal: AbortSignal; show: (text: string) => void }) => unknown,
    ): Promise<Node | null> => {
      if (latest.current.tasks.has(on.key)) {
        setNotice({ text: `“${on.node.title}” is still busy.`, error: false });
        return null;
      }
      const controller = new AbortController();
      const { signal } = controller;
      const update = (task: Running | null): void =>
        setTasks((before) => {
          const after = new Map(before);
          if (task) after.set(on.key, task);
          else after.delete(on.key);
          return after;
        });
      const task: Running = { name, writes, text: "", controller };
      update(task);
      const from = writes ? draftUnder(on.key) : on.key;
      if (writes) go(from);
      let result: CommandResult;
      const done = await change(async () => {
        try {
          result = (await work({
            signal,
            show: (text) => !signal.aborted && update({ ...task, text }),
          })) as CommandResult;
        } catch (cause) {
          if (!signal.aborted) throw cause;
        }
      });
      update(null);
      // (A page or a form opened in the meantime stays open.)
      const { view: now, address: shown } = latest.current;
      const stays = now?.active.key === from && readAddress(shown).window === null;
      if (!done || signal.aborted) {
        if (stays) go(on.key);
        return null;
      }
      if (typeof result === "string") setNotice({ text: result, error: false });
      else if (result instanceof Node) {
        // (It may be gone, if the user deleted it in the meantime.)
        if (stays && result.repository) go(addressNear(result, on.key));
        return result;
      } else if (result) setOverlay({ kind: "found", title: `/${name}`, found: result });
      return null;
    },
    [change, go, addressNear],
  );

  const act = useCallback(
    (on: Asked, action: Action, input: string | Node): void => {
      const { does } = action;
      if (does.kind === "page" || does.kind === "edit") return goTo(on.key, "open", does.kind);
      if (does.kind === "add") {
        const { type } = does;
        const title = String(input);
        if (title === "" || needsForm(type))
          return setOverlay({ kind: "add", type, parent: on.node, title });
        void perform(on, action, () => on.node.add(type, { title }));
        return;
      }
      const { command } = does;
      const scope: SearchOptions = {
        ...(reading.everything ? { scope: repository } : {}),
        ...(reading.kinds ? { kinds: reading.kinds } : {}),
      };
      const run = (): void =>
        void perform(on, { name: action.name, writes: command.writes ?? false }, (call) =>
          runCommand(command, on.node, { ...call, reading: scope, input }),
        );
      const question = command.confirm?.(on.node);
      if (question === undefined) return run();
      setOverlay({
        kind: "confirm",
        question,
        onAnswer: (yes) => {
          setOverlay(null);
          if (yes) run();
        },
      });
    },
    [repository, reading, perform, goTo],
  );

  const say = useCallback(
    async (on: Asked, message: string): Promise<void> => {
      const group = on.key.endsWith("/discussions");
      const said = await perform(on, { name: "say" }, () =>
        group ? on.node.discuss(message) : on.node.say(message),
      );
      if (!said) {
        // It can be corrected and sent again.
        unsent.current.set(on.key, message);
        return setRestored((n) => n + 1);
      }
      const answer = actionsOf(said).find((a) => a.name === "answer");
      if (said instanceof Message && answer)
        act({ key: addressNear(said, on.key), node: said }, answer, "");
    },
    [perform, act, addressNear],
  );

  const mood = useMemo(
    (): Mood => ({
      repository,
      graph,
      revision,
      editable,
      reading,
      setReading,
      go,
      follow: (node) => {
        setOverlay(null);
        goTo(graph.addressOf(node), "follow");
      },
      say: (on, message) => void say(on, message),
      act,
      change,
      add: (type, parent, title = "") => setOverlay({ kind: "add", type, parent, title }),
      stop: (key) => latest.current.tasks.get(draftedBy(key) ?? key)?.controller.abort(),
      unsent: unsent.current,
      restored,
      field,
      focusCard,
      renderCard,
    }),
    [
      repository,
      graph,
      revision,
      editable,
      reading,
      restored,
      go,
      goTo,
      say,
      act,
      change,
      focusCard,
      renderCard,
    ],
  );

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  const closeOverlay = (): void => setOverlay(null);
  const closeWindow = (): void => {
    if (activeKey !== undefined && place.window) goTo(activeKey, "close");
  };
  useEffect(() => setWriting(false), [place.window, overlay]);
  const node = view?.active.kind === "node" ? view.active.node : null;
  return (
    <MoodContext value={mood}>
      <div className="mood">
        <div className="mood-canvas" ref={canvas} tabIndex={-1} onKeyDown={onKeyDown}>
          {view ? (
            <ReactFlow<CardNode>
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onNodeClick={(event, { id }) => {
                if (id !== activeKey) go(id);
                else if (!(event.target as Element).closest(".mood-card__body")) focusCard();
              }}
              onNodeDoubleClick={(event) => {
                if (node && !(event.target as Element).closest(".mood-card__body, button"))
                  openWindow("page");
              }}
              onMoveStart={(event) => {
                if (event) following.current = false;
              }}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              zoomOnDoubleClick={false}
              disableKeyboardA11y
              deleteKeyCode={null}
              selectionKeyCode={null}
              multiSelectionKeyCode={null}
              panActivationKeyCode={null}
              zoomActivationKeyCode={null}
              minZoom={MIN_ZOOM}
              maxZoom={1.6}
              aria-label={name}
            >
              <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
              <Panel position="top-left" className="mood-keys">
                <kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>R</kbd> references ·{" "}
                <kbd>D</kbd> discussions ·{" "}
                {editable && (
                  <>
                    <kbd>Enter</kbd> write · <kbd>/</kbd> commands ·{" "}
                  </>
                )}
                <kbd>Space</kbd> page · <kbd>M</kbd> menu
              </Panel>
              <Panel position="bottom-left" className="mood-buttons">
                <Tool icon="menu" label="Menu" onClick={() => setOverlay({ kind: "menu" })} />
                <Tool icon="plus" label="Zoom in" onClick={() => void zoomIn()} />
                <Tool icon="minus" label="Zoom out" onClick={() => void zoomOut()} />
                <Tool icon="all" label="Show everything" onClick={showAll} />
              </Panel>
            </ReactFlow>
          ) : (
            <Empty />
          )}
        </div>
        {notice && (
          <div className={`mood-notice${notice.error ? " is-error" : ""}`} role="alert">
            <span>{notice.text}</span>
            <button type="button" aria-label="Close" onClick={() => setNotice(null)}>
              <Icon name="close" />
            </button>
          </div>
        )}
        {place.window && node && !overlay && (
          <Window key={place.window} title={node.title} onClose={closeWindow} locked={writing}>
            {place.window === "edit" && editable ? (
              <NodeForm
                key={activeKey}
                node={node}
                type={node.class}
                onWrite={() => setWriting(true)}
                onDone={(changed) => {
                  closeWindow();
                  if (changed) void change(() => undefined);
                }}
              />
            ) : (
              (renderPage?.(node) ?? (
                <Page node={node} onEdit={() => goTo(activeKey!, "switch", "edit")} />
              ))
            )}
          </Window>
        )}
        {overlay?.kind === "menu" && (
          <Window title="Menu" onClose={closeOverlay}>
            <Menu>{menu}</Menu>
          </Window>
        )}
        {overlay?.kind === "found" && (
          <Window title={overlay.title} onClose={closeOverlay}>
            <FoundNodes found={overlay.found} />
          </Window>
        )}
        {overlay?.kind === "confirm" && (
          <Confirm question={overlay.question} onAnswer={overlay.onAnswer} />
        )}
        {overlay?.kind === "add" && (
          <Window
            title={`Add a ${labelOf(overlay.type).toLowerCase()}`}
            onClose={closeOverlay}
            locked={writing}
          >
            <NodeForm
              type={overlay.type}
              parent={overlay.parent}
              title={overlay.title}
              onWrite={() => setWriting(true)}
              onDone={(added) => {
                closeOverlay();
                if (!added) return;
                void change(() => undefined);
                go(addressNear(added, activeKey ?? ""));
              }}
            />
          </Window>
        )}
      </div>
    </MoodContext>
  );
}

/** A repository without any node. */
function Empty() {
  const { repository, editable, add } = useMood();
  return (
    <div className="mood-empty">
      <p>This repository contains no node.</p>
      {editable && (
        <div className="mood-buttons">
          {rootClasses(repository.classes.values()).map((type) => (
            <button key={type.type} type="button" onClick={() => add(type, null)}>
              Add a {labelOf(type).toLowerCase()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Tool({
  icon,
  label,
  onClick,
}: {
  icon: "menu" | "plus" | "minus" | "all";
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}
