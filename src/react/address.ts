/** The address of what is on the screen: `<card>`, `<card>?page` or `<card>?edit`. */
import { useCallback, useEffect, useState } from "react";

export type WindowName = "page" | "edit";

export interface Place {
  /** Address of the active card (see `Graph`). */
  card: string;
  /** Window open over the graph, about the active card. */
  window: WindowName | null;
}

/**
 * Why the address changes: the user moves in the graph, opens or closes a window, goes from one
 * window to another, or follows a link. Only `open` and `follow` deserve a step in the history.
 */
export type Step = "move" | "open" | "close" | "switch" | "follow";

export function readAddress(address: string): Place {
  const [card = "", name] = address.split("?");
  return { card, window: name === "page" || name === "edit" ? name : null };
}

export const writeAddress = ({ card, window }: Place): string =>
  window ? `${card}?${window}` : card;

const fromHash = (): string => globalThis.location?.hash.replace(/^#\/?/, "") ?? "";

/** In the entries of the history that opened a window: the Back button closes it. */
const OPENED = { mood: "window" };
const isOpened = (state: unknown): boolean =>
  typeof state === "object" && state !== null && (state as typeof OPENED).mood === OPENED.mood;

/** The address given by the app, or else the one after `#/` in the address of the page. */
export function useAddress(
  given: string | undefined,
  onNavigate: ((address: string, step: Step) => void) | undefined,
): [string, (address: string, step: Step) => void] {
  const [own, setOwn] = useState(fromHash);
  const controlled = given !== undefined;

  useEffect(() => {
    if (controlled) return;
    const read = (): void => setOwn(fromHash());
    addEventListener("popstate", read);
    addEventListener("hashchange", read);
    return () => {
      removeEventListener("popstate", read);
      removeEventListener("hashchange", read);
    };
  }, [controlled]);

  const navigate = useCallback(
    (address: string, step: Step) => {
      onNavigate?.(address, step);
      if (controlled) return;
      if (step === "close" && isOpened(history.state)) return history.back();
      const url = `#/${address}`;
      if (step === "open") history.pushState(OPENED, "", url);
      else if (step === "follow") history.pushState(null, "", url);
      else history.replaceState(step === "switch" ? history.state : null, "", url);
      setOwn(address);
    },
    [controlled, onNavigate],
  );
  return [given ?? own, navigate];
}
