import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A stable function that always runs the latest `fn` — for an effect that
 * should re-run when its own inputs change, not whenever a callback it calls
 * is recreated (React 19.2's `useEffectEvent`, which React 18 lacks). Call it
 * from effects and handlers, never while rendering.
 */
export function useEffectEvent<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
