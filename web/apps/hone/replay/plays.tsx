import { ChevronLeft, Play } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Button, IconButton, Panel } from "../../../../packages/ui/src";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import { highlightNames } from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { scrollerOf, viewOf } from "../../scroller";
import { sameExposure, stamp } from "./clock";
import { FilmPractice, type PracticeActions } from "./film-practice";
import { replayClock } from "./timeline";

export type Study = { play: ReplayPlay; step?: number };

export function Highlight({
  item,
  now,
  back,
  watch,
  freeze,
  ...actions
}: PracticeActions & {
  item: ReplayHighlight;
  now?: number;
  back: () => void;
  watch: () => void;
  freeze: (seconds: number) => void;
}) {
  const stops = [
    ["Before", item.before],
    ["Play", item.at],
    ["After", item.after],
  ] as const;
  const digits = stops.every(([, t]) => Number.isInteger(t))
    ? 0
    : ([1, 2, 3].find(
        (n) => new Set(stops.map(([, t]) => stamp(t, n))).size === 3,
      ) ?? 3);
  return (
    <section className="rp-stack">
      <header className="rp-line">
        <IconButton label="Back to timeline" variant="quiet" onClick={back}>
          <ChevronLeft size={21} aria-hidden />
        </IconButton>
        <h2>{highlightNames[item.kind]}</h2>
      </header>
      <Panel className="rp-study">
        <Button variant="primary" onClick={watch}>
          <Play size={17} aria-hidden />
          Watch highlight
        </Button>
        <ol className="rp-steps" aria-label="Highlight frames">
          {stops.map(([name, t]) => (
            <li key={name}>
              <Button
                aria-pressed={now !== undefined && sameExposure(t, now)}
                onClick={() => freeze(t)}
              >
                {name}
                <span className="rp-time">{stamp(t, digits)}</span>
              </Button>
            </li>
          ))}
        </ol>
      </Panel>
      <FilmPractice target={item} {...actions} />
    </section>
  );
}

// The pinned picture can leave half a control visible after the new cue
// expands. Align the next whole row once, without snapping manual scroll.
function revealStep(row: HTMLLIElement) {
  row.scrollIntoView({ block: "nearest", behavior: "instant" });
  const layout = row.closest(".rp-split");
  const picture = layout?.querySelector(".rp-image");
  if (!layout || !picture || getComputedStyle(picture).position !== "sticky")
    return;
  const edge = (
    picture.querySelector(".rp-pin-control") ?? picture
  ).getBoundingClientRect().bottom;
  const rows = Array.from(
    layout.querySelectorAll<HTMLElement>(
      ".rp-console > *, .rp-stack > header, .rp-study > p:first-child, .rp-study > button, .rp-steps > li",
    ),
  );
  for (const [i, item] of rows.entries()) {
    const { top, bottom } = item.getBoundingClientRect();
    if (top >= edge) return;
    if (bottom > edge || item === row) {
      const page = scrollerOf(layout);
      if (!page) return;
      // Keep the full action when it fits above the expanded step.
      const room = viewOf(page).bottom - edge;
      const fits = row.getBoundingClientRect().bottom - top <= room;
      const next = item === row || fits ? item : rows[i + 1];
      if (next) {
        const start = next.getBoundingClientRect().top;
        const previous = rows[rows.indexOf(next) - 1];
        const before = previous?.getBoundingClientRect().bottom ?? start;
        const spare = room - (row.getBoundingClientRect().bottom - start);
        const gap = Math.max(0, Math.min(start - before, spare));
        page.scrollBy({
          top: Math.floor(start - edge - gap),
          behavior: "instant",
        });
      }
      return;
    }
  }
}

export function Breakdown({
  study,
  onStep,
  run,
  back,
  index,
  ...actions
}: PracticeActions & {
  study: Study;
  index?: number;
  onStep: (n: number) => void;
  run: () => void;
  back: () => void;
}) {
  const { step, play: p } = study;
  const at = step !== undefined ? p.steps[step] : undefined;
  const selected = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (study.step !== undefined && selected.current)
      revealStep(selected.current);
  }, [study]);
  return (
    <section className="rp-stack">
      <header className="rp-line">
        <IconButton label="All plays" variant="quiet" onClick={back}>
          <ChevronLeft size={21} aria-hidden />
        </IconButton>
        <h2>{p.title}</h2>
      </header>
      <Panel className="rp-study">
        <p>{p.cue}</p>
        <Button variant="primary" onClick={run}>
          <Play size={17} aria-hidden />
          Watch play
        </Button>
        <ol className="rp-steps">
          {p.steps.map((s, i) => (
            <li key={s.seconds} ref={step === i ? selected : undefined}>
              <Button
                variant="quiet"
                aria-pressed={step === i}
                onClick={() => onStep(i)}
              >
                <span className="rp-time">{replayClock(s.seconds)}</span>
                {s.title}
              </Button>
              {s === at && (
                <>
                  {!!s.marks.length && (
                    <ol className="rp-marks">
                      {s.marks.map((m, j) => (
                        <li key={m.name + m.x}>
                          <span>{j + 1}</span>
                          {m.name}
                        </li>
                      ))}
                    </ol>
                  )}
                  <p>{s.read}</p>
                  <p>{s.action}</p>
                </>
              )}
            </li>
          ))}
        </ol>
        <p className="hone-room__meta">{p.limit}</p>
      </Panel>
      <h2>Next time</h2>
      <p>{p.counter}</p>
      <FilmPractice target={p} index={index} {...actions} />
    </section>
  );
}
