/** A window over the graph. */
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon.tsx";

export function Window({
  title,
  onClose,
  locked = false,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Something is being written: Escape does not close it. */
  locked?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const window = dialog.current;
    if (!window || window.open) return;
    window.showModal();
    (window.querySelector<HTMLElement>("[data-autofocus]") ?? window).focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="mood-window"
      tabIndex={-1}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) onClose();
      }}
      // (After two Escapes, browsers close it anyway.)
      onClose={onClose}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" aria-label="Back to the graph" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Confirm({
  question,
  onAnswer,
}: {
  question: string;
  onAnswer: (yes: boolean) => void;
}) {
  return (
    <Window title={question} onClose={() => onAnswer(false)}>
      <div className="mood-buttons">
        <button type="button" onClick={() => onAnswer(false)} data-autofocus>
          Cancel
        </button>
        <button type="button" className="mood-button--danger" onClick={() => onAnswer(true)}>
          Confirm
        </button>
      </div>
    </Window>
  );
}
