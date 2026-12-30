/** The cards move to their new place in a short animation, so that the eye can follow them. */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Point } from "../graph/layout.ts";

export const MOVE_MS = 260;

const isStill = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Duration of a move, for the user's settings. */
export const moveDuration = (): number => (isStill() ? 0 : MOVE_MS);

const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Where the cards are drawn on their way to `target`; new cards appear at their place. */
export function useMovingPositions(
  target: ReadonlyMap<string, Point>,
  /** They jump instead, until the first view is ready. */
  jump: RefObject<boolean>,
): ReadonlyMap<string, Point> {
  const [shown, setShown] = useState(target);
  const current = useRef(shown);
  current.current = shown;
  useEffect(() => {
    const from = current.current;
    if (from === target) return;
    const moves = [...target].some(([key, to]) => {
      const at = from.get(key);
      return at && (Math.abs(at.x - to.x) > 0.5 || Math.abs(at.y - to.y) > 0.5);
    });
    if (!moves || jump.current || isStill()) return setShown(target);
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.max(0, (now - start) / MOVE_MS);
      if (t >= 1) return setShown(target);
      const k = ease(t);
      setShown(
        new Map(
          [...target].map(([key, to]) => {
            const at = from.get(key) ?? to;
            return [key, { x: at.x + (to.x - at.x) * k, y: at.y + (to.y - at.y) * k }];
          }),
        ),
      );
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, jump]);
  return shown;
}
