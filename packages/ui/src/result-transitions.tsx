import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  animateResult,
  useReducedMotion,
  useResultChange,
} from "./motion-preference.js";

type Detail = {
  children: ReactNode;
  motion?: boolean;
  effect?: "pop" | "receipt";
  className?: string;
};

type Running = { stop: (complete: boolean) => void };

/** Keep the last visible subtree in place while it leaves. It becomes
 * unavailable to assistive technology and interaction immediately. */
export function Presence({
  present,
  keepMounted,
  children,
  onComplete,
  motion = true,
  effect = "receipt",
  className = "",
}: Detail & {
  present: boolean;
  keepMounted?: boolean;
  onComplete?: (present: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(present);
  const pending = useRef<Running | null>(null);
  const callback = useRef(onComplete);
  const [retained, setRetained] = useState(present);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    callback.current = onComplete;
    const allowed = motion && !reduced;
    if (previous.current === present) {
      if (!allowed) pending.current?.stop(true);
      return;
    }
    previous.current = present;
    pending.current?.stop(false);
    if (present) setRetained(true);
    function complete() {
      if (!present) setRetained(false);
      callback.current?.(present);
    }
    const animation =
      allowed && root.current ? animateResult(root.current, effect) : null;
    if (!animation) {
      complete();
      return;
    }
    if (!present) animation.effect?.updateTiming({ direction: "reverse" });
    function finish() {
      stop(true);
    }
    function stop(final: boolean) {
      if (!animation || pending.current?.stop !== stop) return;
      pending.current = null;
      animation.removeEventListener("finish", finish);
      animation.removeEventListener("cancel", finish);
      if (animation.playState !== "finished" && animation.playState !== "idle")
        animation.cancel();
      if (final) complete();
    }
    pending.current = { stop };
    animation.addEventListener("finish", finish);
    animation.addEventListener("cancel", finish);
  });
  useLayoutEffect(() => () => pending.current?.stop(false), []);
  if (!present && !retained && !keepMounted) return null;
  return (
    <div
      ref={root}
      className={`ui-presence ${className}`}
      data-state={present ? "present" : retained ? "leaving" : "hidden"}
      inert={!present}
      aria-hidden={!present || undefined}
    >
      {children}
    </div>
  );
}

/** Both alternatives size one track. The current answer replaces the
 * previous one in the same commit as its accessible representation. */
export function Swap({
  active,
  children,
  fallback,
  motion = true,
  effect = "pop",
  className = "",
}: Detail & {
  active: boolean;
  fallback: ReactNode;
}) {
  const node = useResultChange<HTMLSpanElement>(active, effect, motion);
  return (
    <span ref={node} className={`ui-swap ${className}`}>
      <span inert={active} aria-hidden={active || undefined}>
        {fallback}
      </span>
      <span inert={!active} aria-hidden={!active || undefined}>
        {children}
      </span>
    </span>
  );
}

/** Enhance a result on entry. Never gate its visibility on JavaScript,
 * observer support, a threshold, or animation completion. */
export function Reveal({
  children,
  repeat = false,
  effect = "receipt",
  motion = true,
  className = "",
}: Detail & {
  repeat?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef(false);
  useLayoutEffect(() => {
    const node = root.current;
    if (
      !node ||
      !motion ||
      (!repeat && seen.current) ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    let wasOutside = false;
    let active: Animation | null = null;
    let watching = true;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!watching) break;
        if (!entry.isIntersecting) {
          wasOutside = true;
          active?.cancel();
          active = null;
        } else if (wasOutside) {
          wasOutside = false;
          seen.current = true;
          active = animateResult(node, effect);
          if (!repeat) {
            watching = false;
            observer.disconnect();
          }
        }
      }
    });
    observer.observe(node);
    return () => {
      watching = false;
      observer.disconnect();
      active?.cancel();
    };
  }, [repeat, effect, motion]);
  return (
    <div className={`ui-reveal ${className}`} ref={root}>
      {children}
    </div>
  );
}
