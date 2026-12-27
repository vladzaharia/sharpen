import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Share2,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, celly, IconButton } from "../../../../packages/ui/src";
import { unseen } from "../../../../packages/ui/src/motion";
import { wonScore } from "../../../../src/copy";
import { Styles } from "../../../shell/styles";
import { usePageDetail } from "../../../use-page-search";
import { Card, picturesOf } from "./card";
import type { Pictures } from "./card-parts";
import { countOf, type Facts, pagesOf } from "./cards";
import { useFacts } from "./facts";
import styles from "./story.css?url";
import { beatOf, enter, fly, hop, MVP_AT, rise, wonAt } from "./story-motion";
import { usePictures } from "./use-pictures";

/** How long the steps take to play the night. */
const NIGHT = 2600;
/** A drag from the edge of the phone belongs to the phone. */
const EDGE = 24;

export function StoryButton() {
  const detail = usePageDetail("detail");
  return (
    <Button variant="primary" size="big" onClick={() => detail.open("story")}>
      <Play aria-hidden /> Story
    </Button>
  );
}

/** The final as a few full pages that turn by themselves. */
export function Story({ onClose }: { onClose: () => void }) {
  const facts = useFacts();
  return facts && <Pages facts={facts} onClose={onClose} />;
}

function Pages({ facts, onClose }: { facts: Facts; onClose: () => void }) {
  const detail = usePageDetail("detail");
  const pictures = usePictures(picturesOf(facts));
  const pages = pagesOf(facts);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const slat = useRef<HTMLElement>(null);
  const [{ at, turn, back }, setPage] = useState({
    at: 0,
    turn: 0,
    back: false,
  });
  // Nothing turns by itself for a reader who wants no motion.
  const [stopped, setStopped] = useState(unseen);
  const [pressed, setPressed] = useState(false);
  const [played, setPlayed] = useState(Number.POSITIVE_INFINITY);
  const opening = useRef<Animation>(undefined);
  /** The page that was just left, while it flies off. */
  const left = useRef<Node>(undefined);
  const page = pages[at] ?? pages[0];
  const running = !!pictures && !stopped && !pressed;
  const go = (by: number) => {
    if (at + by >= pages.length) return onClose();
    left.current = stage.current?.querySelector("[data-now]")?.cloneNode(true);
    setPage({ at: Math.max(0, at + by), turn: turn + 1, back: by < 0 });
  };
  const next = useRef(go);
  next.current = go;

  useLayoutEffect(() => {
    const story = dialog.current;
    if (!story) return;
    if (!story.open) story.showModal();
    story.focus({ preventScroll: true });
    if (!unseen()) opening.current = rise(story);
    // The page under the story does not scroll while it is open.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      // Removing an open dialog drops the focus; closing it gives it back.
      story.close();
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a turn sends a page off.
  useLayoutEffect(() => {
    const old = left.current;
    if (!(old instanceof HTMLElement) || unseen()) return;
    old.removeAttribute("data-now");
    stage.current?.appendChild(old);
    const gone = () => old.remove();
    fly(old, back).finished.then(gone, gone);
  }, [turn]);

  // The bar over the page is its clock: whatever moves here stops with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each turn starts its page again.
  useLayoutEffect(() => {
    const card = stage.current?.querySelector("[data-now] svg");
    if (!pictures || !page || !card || !slat.current) return;
    const { kind, ms } = page;
    const still = unseen();
    const clock = slat.current.animate(
      [{ scale: still ? "1 1" : "0 1" }, { scale: "1 1" }],
      { duration: ms, fill: "forwards" },
    );
    clock.onfinish = () => next.current(1);
    if (still) {
      setPlayed(Number.POSITIVE_INFINITY);
      return () => clock.cancel();
    }
    enter(card, kind, facts.score);
    setPlayed(0);
    const won = facts.score.home > facts.score.away;
    const cheer =
      kind === "score" && won
        ? { at: wonAt(facts.score), part: "winning", kind: "win" as const }
        : kind === "night" && facts.night?.mvp
          ? { at: MVP_AT, part: "word", kind: "mvp" as const }
          : null;
    let cheered = false;
    let frame = requestAnimationFrame(function tick() {
      const now = Number(clock.currentTime ?? 0);
      if (kind === "score" || kind === "steps") setPlayed(now);
      const part = card.querySelector<SVGElement>(
        `[data-part="${cheer?.part}"]`,
      );
      if (cheer && !cheered && part && now >= cheer.at) {
        cheered = true;
        celly(part, {
          kind: cheer.kind,
          colors: [facts.us.colour].filter((color) => !!color) as string[],
        });
      }
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      clock.cancel();
    };
  }, [turn, !!pictures]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page starts as the last one stood.
  useLayoutEffect(() => {
    for (const moving of dialog.current?.getAnimations({ subtree: true }) ??
      []) {
      if (moving instanceof CSSTransition) continue;
      // The story itself always opens: half open, its buttons cannot be pressed.
      if (moving === opening.current) continue;
      if (!running && moving.playState === "running") moving.pause();
      if (running && moving.playState === "paused") moving.play();
    }
  }, [running, turn, !!pictures]);

  useEffect(() => {
    const hide = () => document.hidden && setStopped(true);
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  const press = useRef<{ x: number; y: number; at: number }>(undefined);
  /** The click after a long press or a swipe is not a tap. */
  const spent = useRef(false);
  const down = ({
    clientX: x,
    clientY: y,
    timeStamp,
    button,
  }: PointerEvent) => {
    if (button) return;
    spent.current = false;
    press.current = { x, y, at: timeStamp };
    setPressed(true);
  };
  const up = ({
    clientX,
    clientY,
    timeStamp,
    type,
  }: globalThis.PointerEvent) => {
    const from = press.current;
    if (!from) return;
    press.current = undefined;
    setPressed(false);
    const across = clientX - from.x;
    const own = from.x > EDGE && from.x < innerWidth - EDGE;
    spent.current =
      type !== "pointerup" ||
      timeStamp - from.at > 300 ||
      Math.abs(across) > 10;
    if (
      type === "pointerup" &&
      own &&
      Math.abs(across) > 40 &&
      Math.abs(across) > Math.abs(clientY - from.y) &&
      (across < 0 || at > 0)
    )
      go(across < 0 ? 1 : -1);
  };
  const released = useRef(up);
  released.current = up;
  // It may be let go outside of the picture.
  useEffect(() => {
    const release = (event: globalThis.PointerEvent) => released.current(event);
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
    return () => {
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
    };
  }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight") go(1);
    else if (event.key === "ArrowLeft") at > 0 && go(-1);
    else if (event.key === " " && !(event.target as Element).closest("button"))
      setStopped(!stopped);
    else return;
    event.preventDefault();
  };
  const turned = (by: number) => {
    if (spent.current) spent.current = false;
    else go(by);
  };

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className="stride-story"
      aria-label="The recap as a story"
      data-scheme="dark"
      data-night
      onKeyDown={keys}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <Styles href={styles} />
      <header>
        <ol aria-hidden>
          {pages.map(({ kind }, index) => (
            <li key={kind} data-done={index < at || undefined}>
              <i ref={index === at ? slat : undefined} />
            </li>
          ))}
        </ol>
        <IconButton
          label={stopped ? "Play" : "Pause"}
          variant="quiet"
          onClick={() => setStopped(!stopped)}
        >
          {stopped ? <Play aria-hidden /> : <Pause aria-hidden />}
        </IconButton>
        <IconButton label="Close" variant="quiet" onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </header>
      {/* biome-ignore lint/a11y/useSemanticElements: it only watches the finger. */}
      <div
        ref={stage}
        className="stride-story__stage"
        role="group"
        onPointerDown={down}
        // A tap leaves the keys with the story, so Space still pauses it.
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div
          key={turn}
          className="stride-story__page"
          data-now
          data-club-name={facts.us.name}
          data-final={
            facts.score && wonScore(`${facts.score.home}–${facts.score.away}`)
          }
        >
          {page && pictures && (
            <Drawn
              kind={page.kind}
              facts={facts}
              pictures={pictures}
              played={played}
            />
          )}
        </div>
        <button
          type="button"
          className="stride-story__turn"
          aria-label="Back"
          disabled={at === 0}
          onClick={() => turned(-1)}
        >
          <ChevronLeft aria-hidden />
        </button>
        <button
          type="button"
          className="stride-story__turn"
          aria-label="Next"
          onClick={() => turned(1)}
        >
          <ChevronRight aria-hidden />
        </button>
      </div>
      <footer>
        <Button
          variant="primary"
          size="big"
          wide
          onClick={() => detail.open("share")}
        >
          <Share2 aria-hidden /> Share
        </Button>
      </footer>
      <p className="sr-only" aria-live="polite">
        {page?.says}
      </p>
    </dialog>
  );
}

function Drawn({
  kind,
  facts,
  pictures,
  played,
}: {
  kind: Parameters<typeof Card>[0]["kind"];
  facts: Facts;
  pictures: Pictures;
  played: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const now = Math.min(100, (played / NIGHT) * 100);
  const score =
    kind === "score"
      ? countOf(facts, Math.floor(played / beatOf(facts.score)))
      : undefined;
  const shown = useRef(0);
  useLayoutEffect(() => {
    const goals = box.current?.querySelectorAll("[data-goal]") ?? [];
    const last = goals[goals.length - 1];
    if (kind === "steps" && now < 100 && goals.length > shown.current && last)
      hop(last);
    shown.current = goals.length;
  }, [now, kind]);
  return (
    <div ref={box}>
      <Card
        kind={kind}
        facts={facts}
        pictures={pictures}
        names={kind !== "score"}
        score={score}
        now={now}
      />
    </div>
  );
}
