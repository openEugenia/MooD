/**
 * The field of the active card. A message does what is most natural for the class of the node; `/`
 * lists its methods. Escape gives the keys back to the graph, and what is written stays there.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  actionsOf,
  matchingActions,
  matchingNodes,
  placeOf,
  readAction,
  type Action,
} from "../graph/actions.ts";
import type { Card } from "../graph/graph.ts";
import { styleOf } from "../graph/style.ts";
import { Node } from "../node.ts";
import { useMood } from "./context.ts";
import { Icon } from "./Icon.tsx";

type Option = { action: Action; node?: Node };

export function Field({ card }: { card: Card }) {
  const { repository, revision, unsent, field, say, act, focusCard } = useMood();
  const { node, key } = card;
  const [text, setText] = useState(() => unsent.get(key) ?? "");
  const [focused, setFocused] = useState(false);
  const [chosen, setChosen] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  // (The nodes change in place: `revision` tells when.)
  const actions = useMemo(
    () => (card.kind === "group" ? [] : actionsOf(node)),
    [card.kind, node, revision],
  );
  const written = readAction(text);
  const action = written && actions.find((a) => a.name === written.name);
  const options = useMemo((): Option[] => {
    if (text === "") return actions.map((action) => ({ action }));
    if (!written) return [];
    if (written.input === null)
      return matchingActions(actions, written.name).map((action) => ({ action }));
    const input = written.input;
    return action?.choices
      ? matchingNodes(action.choices(), input).map((node) => ({ action, node }))
      : [];
  }, [actions, text]);
  // Nothing is chosen in advance until something is written.
  const selected = text === "" ? chosen - 1 : Math.min(chosen, options.length - 1);
  const open = focused && options.length > 0;

  const write = (next: string): void => {
    setText(next);
    setChosen(0);
    if (next === "") unsent.delete(key);
    else unsent.set(key, next);
  };
  const { field: placeholder } =
    card.kind === "group" ? Node.style : styleOf(node.class, repository.classes);

  // As tall as its text.
  useEffect(() => {
    const area = field.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  }, [text, field]);

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const run = (action: Action, input: string | Node): void => {
    write("");
    focusCard();
    act(card, action, input);
  };
  const pick = ({ action, node }: Option): void => {
    if (node) run(action, node);
    else if (action.input) {
      write(`/${action.name} `);
      field.current?.focus();
    } else run(action, "");
  };
  const send = (): void => {
    const option = open ? options[selected] : undefined;
    if (option) return pick(option);
    const input = written?.input?.trim() ?? "";
    if (action && !action.choices && (input !== "" || !action.input || action.optional))
      return run(action, input);
    // An unknown command, or one that is not complete, is not a message.
    if (written || text.trim() === "") return;
    write("");
    focusCard();
    say(card, text.trim());
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    // (While a character is being composed, the keys belong to the keyboard of the system.)
    if (event.nativeEvent.isComposing) return;
    event.stopPropagation();
    if (event.key === "Escape") focusCard();
    else if (event.key === "Enter" && !event.shiftKey) send();
    else if (open && event.key === "ArrowDown")
      setChosen(Math.min(selected + 1, options.length - 1) + (text === "" ? 1 : 0));
    else if (open && event.key === "ArrowUp")
      setChosen(Math.max(selected - 1, 0) + (text === "" ? 1 : 0));
    else if (open && event.key === "Tab" && !event.shiftKey && options[selected] && text !== "")
      pick(options[selected]);
    else return;
    event.preventDefault();
  };

  const missing = action?.input && written?.input === "" ? action : null;
  return (
    <div className="mood-field">
      <div className="mood-field__box">
        <textarea
          ref={field}
          rows={1}
          value={text}
          placeholder={actions.length > 0 ? `${placeholder}, or / for its commands` : placeholder}
          aria-label={`${placeholder}: ${node.title}`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open && selected >= 0 ? `${id}-${selected}` : undefined}
          onChange={(event) => write(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        <button
          type="button"
          aria-label="Send"
          disabled={text.trim() === ""}
          onMouseDown={(event) => event.preventDefault()}
          onClick={send}
        >
          <Icon name="send" />
        </button>
      </div>
      {missing && (
        <p className="mood-field__hint">
          {missing.optional
            ? `Write its ${missing.input}, or press Enter for a form.`
            : `${missing.choices ? "Choose" : "Write"}: ${missing.input}`}
        </p>
      )}
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" className="mood-field__list">
          {options.map((option, i) => (
            <li
              key={option.node ? `${option.node.path}/` : option.action.name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === selected}
              // (The field keeps the focus.)
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(option)}
            >
              {option.node ? (
                <>
                  <strong>{option.node.title}</strong>
                  <span>{placeOf(option.node)}</span>
                </>
              ) : (
                <>
                  <code>/{option.action.name}</code>
                  <span>{option.action.description}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
