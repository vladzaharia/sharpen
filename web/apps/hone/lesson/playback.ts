import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "../../../../packages/ui/src";
import type { Scene } from "../../../../src/training/motion";
import { clamp } from "./geometry";

let active: (() => void) | undefined;

/** One active replay across every mounted lesson, including a comparison. */
export function stopPlayback() {
  const pause = active;
  active = undefined;
  pause?.();
}

/** Register a private player with the same controls as the training board. */
export function playExclusively(pause: () => void) {
  stopPlayback();
  active = pause;
  return () => {
    if (active === pause) active = undefined;
  };
}

export function phaseAt(scene: Scene, time: number) {
  const [read, finish] = scene.cueAt ?? [
    scene.decision * 0.67,
    scene.decision + (100 - scene.decision) * 0.55,
  ];
  return time < read ? 0 : time < finish ? 1 : 2;
}

export function usePlayback(
  scene: Pick<Scene, "duration" | "decision">,
  slow: boolean,
) {
  const stage = useRef<HTMLFieldSetElement>(null);
  const position = useRef(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [path, setPath] = useState(false);
  const reduced = useReducedMotion();
  const show = useCallback((percent: number) => {
    if (!Number.isFinite(percent)) return;
    position.current = clamp(percent);
    setTime(position.current);
  }, []);
  const pause = useCallback(() => {
    if (active === pause) active = undefined;
    setPlaying(false);
  }, []);

  useLayoutEffect(
    () => () => {
      if (active === pause) active = undefined;
    },
    [pause],
  );

  useEffect(() => {
    if (!playing || !stage.current) return;
    const onVisibility = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            if (entries.at(-1)?.isIntersecting === false) pause();
          });
    observer?.observe(stage.current);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [playing, pause]);

  useEffect(() => {
    if (!playing) return;
    const msPerPercent = scene.duration * (slow ? 20 : 10);
    let timer: number;
    if (reduced) {
      // With reduced motion the same controls play three still frames.
      // Seeking remains continuous and entirely under the viewer's control.
      const advance = () => {
        const next = position.current < scene.decision ? scene.decision : 100;
        timer = window.setTimeout(
          () => {
            if (active !== pause) return;
            show(next);
            if (next === 100) pause();
            else advance();
          },
          (next - position.current) * msPerPercent,
        );
      };
      advance();
      return () => window.clearTimeout(timer);
    }
    const start = performance.now();
    const from = position.current;
    const tick = (now: number) => {
      if (active !== pause) return;
      show(from + Math.max(0, now - start) / msPerPercent);
      if (position.current >= 100) pause();
      else timer = requestAnimationFrame(tick);
    };
    timer = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(timer);
  }, [playing, reduced, slow, scene.decision, scene.duration, show, pause]);

  function play() {
    playExclusively(pause);
    if (position.current >= 100) show(0);
    setPlaying(true);
  }
  function seek(next: number) {
    stopPlayback();
    show(next);
  }
  function togglePath() {
    stopPlayback();
    setPath(playing || !path);
  }
  return {
    stage,
    time,
    playing,
    play,
    pause,
    seek,
    path: path && !playing,
    togglePath,
  };
}
