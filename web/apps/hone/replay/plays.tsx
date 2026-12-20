import { ArrowRight, ChevronLeft, Play } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  IconButton,
  ListRow,
  Options,
  Panel,
  RowList,
  Segmented,
} from "../../../../packages/ui/src";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import { highlightNames } from "../../../../src/team/coaching/replay-highlights";
import type { MotionPoint } from "../../../../src/team/coaching/replay-motion";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { printLabel } from "../../../../src/team/coaching/replay-print";
import { summaries, validSetup } from "../../../../src/training/summary";
import { sameExposure, stamp } from "./clock";
import {
  atEvent,
  duringShifts,
  jumpId,
  type Log,
  shiftDetail,
  within,
} from "./game-log";
import { visibleEntries } from "./route-data";
import { canUseShifts } from "./scope";
import type { events, Jump, Window } from "./timeline";
import { replayClock } from "./timeline";

export type Study = { play: ReplayPlay; step?: number };

const filters = [
  { id: "all", name: "All events", test: () => true },
  { id: "coach", name: "Coaching", test: (j: Jump) => !!(j.play || j.moment) },
  {
    id: "mine",
    name: "My plays",
    test: (j: Jump) => j.moment?.scope === "You" || j.control === "player",
  },
  {
    id: "goals",
    name: "Goals",
    test: (j: Jump) => !!j.goal || j.highlight?.kind === "goal",
  },
  { id: "moves", name: "Highlights", test: (j: Jump) => !!j.highlight },
  { id: "puck", name: "Puck control", test: (j: Jump) => !!j.control },
];
const panes = [
  { value: "all", label: "Timeline" },
  { value: "shifts", label: "Shifts" },
];

// The queue behind a decision and the visible chapter list must agree, even
// when the review window starts outside the shift or two kits reuse a number.
export function reviewEvents(
  log: Log,
  filter: string,
  scope?: Window,
  observations?: MotionPoint[],
  shirt?: number,
) {
  const feed = within(log, scope).filter(
    (j) => !scope || j.shift === undefined,
  );
  if (filter === "ice" && canUseShifts(log, scope)) return duringShifts(log);
  if (filter === "visible") {
    if (!observations?.length || shirt === undefined) return [];
    return visibleEntries(feed, observations, shirt, scope);
  }
  const test = filters.find((f) => f.id === filter)?.test;
  return test && filter !== "all" ? feed.filter(test) : feed;
}
export function nextMoment(entries: Jump[], id: string) {
  const at = entries.findIndex((j) => j.moment?.id === id);
  return at < 0 ? undefined : entries.slice(at + 1).find((j) => j.moment);
}

export function Chapters({
  groups,
  log,
  scope,
  filter: controlled,
  onFilterChange,
  select,
  current,
  observations,
  shirt,
  shift,
  shiftNumber,
  watchAll,
  stopAfter,
  choose,
  watch,
}: {
  groups: ReturnType<typeof events>;
  log: Log;
  scope?: Window;
  filter?: string;
  onFilterChange?: (filter: string) => void;
  select: (jump: Jump) => void;
  current?: number | string;
  observations?: MotionPoint[];
  shirt?: number;
  shift?: number;
  shiftNumber?: number;
  watchAll?: () => void;
  stopAfter?: () => void;
  choose: (i: number | undefined) => void;
  watch: () => void;
}) {
  const [tab, setTab] = useState("all");
  const [local, setLocal] = useState("all");
  const filter = controlled ?? local;
  function change(value: string) {
    if (controlled === undefined) setLocal(value);
    onFilterChange?.(value);
  }
  const estimates = groups.find((g) => g.id === "shifts")?.estimated;
  const byShift = tab === "shifts" && !!log.shifts.length;
  const onIce = canUseShifts(log, scope);
  const during = onIce && filter === "ice";
  const feed = useMemo(
    () => within(log, scope).filter((j) => !scope || j.shift === undefined),
    [log, scope],
  );
  const options = useMemo(() => {
    const list = filters.filter((f) => f.id === "all" || feed.some(f.test));
    if (onIce)
      list.splice(1, 0, {
        id: "ice",
        name:
          shiftNumber === undefined
            ? "During shifts"
            : `During shifts · #${shiftNumber}`,
        test: () => true,
      });
    if (shirt !== undefined && observations?.length) {
      list.splice(1, 0, {
        id: "visible",
        name: `In view · ${printLabel(shirt)}`,
        test: () => true,
      });
    }
    return list;
  }, [feed, shirt, observations, onIce, shiftNumber]);
  const filterNow = options.find((f) => f.id === filter) ?? filters[0];
  const items = useMemo(() => {
    if (byShift)
      return log.shifts.map((j) => ({ ...j, detail: shiftDetail(log, j) }));
    return reviewEvents(
      log,
      filterNow?.id ?? "all",
      scope,
      observations,
      shirt,
    );
  }, [byShift, log, filterNow?.id, observations, shirt, scope]);
  if (!log.entries.length) return null;
  return (
    <section className="rp-log" aria-label="Game events">
      {log.shifts.length ? (
        <Segmented
          label="Jump to"
          hideLabel
          value={byShift ? "shifts" : "all"}
          onValueChange={(next) => {
            if (next === "shifts" && during) change("all");
            setTab(next);
          }}
          options={panes}
        />
      ) : null}
      {!byShift && (
        <div className="rp-line rp-log-header">
          {log.shifts.length ? (
            <Options
              aria-label="Time on ice"
              empty="Full game"
              value={shift === undefined ? "" : String(shift)}
              options={log.shifts.map((j) => ({
                id: String(j.shift),
                name: j.name,
              }))}
              onChange={(e) => {
                const value = e.currentTarget.value;
                if (during) change("all");
                choose(value === "" ? undefined : Number(value));
              }}
            />
          ) : (
            <h2>Timeline</h2>
          )}
          {options.length > 1 && (
            <Options
              aria-label="Show events"
              value={filterNow?.id ?? "all"}
              options={options}
              onChange={(e) => change(e.currentTarget.value)}
            />
          )}
        </div>
      )}
      {!!estimates && (byShift || !!scope || during) && (
        <span className="replay-meta">
          {estimates === 1
            ? "1 estimated start or end"
            : `${estimates} estimated starts or ends`}
        </span>
      )}
      {stopAfter && shift !== undefined && (
        <div className="rp-line rp-log-header">
          <strong role="status">
            Shift {shift + 1} of {log.shifts.length}
          </strong>
          <Button onClick={stopAfter}>Stop after shift</Button>
        </div>
      )}
      {byShift && watchAll && !stopAfter && (
        <Button variant="primary" onClick={watchAll}>
          <Play size={17} aria-hidden /> Play all shifts
        </Button>
      )}
      {!byShift && scope && !stopAfter && (
        <Button variant="primary" onClick={watch}>
          <Play size={17} aria-hidden /> Watch shift ·{" "}
          {replayClock(scope.start)}–{replayClock(scope.end)}
        </Button>
      )}
      {items.length ? (
        <RowList
          label={byShift ? "Shifts" : "Game timeline"}
          cells={{ last: true, badge: true }}
        >
          {items.map((item) => (
            <ListRow
              key={jumpId(item)}
              name={item.name}
              meta={item.detail}
              badge={
                <span className="rp-time">{replayClock(atEvent(item))}</span>
              }
              open={
                <button
                  type="button"
                  aria-current={current === jumpId(item) ? "true" : undefined}
                  onClick={() => {
                    if (item.shift !== undefined) {
                      setTab("all");
                      change("all");
                    }
                    select(item);
                  }}
                />
              }
            />
          ))}
        </RowList>
      ) : (
        <p className="replay-meta">
          {filterNow?.id === "visible"
            ? "No events with this jersey in view."
            : during
              ? "No reviewed plays during these shifts."
              : "No reviewed plays during this shift."}
        </p>
      )}
    </section>
  );
}

export function Highlight({
  item,
  now,
  back,
  watch,
  freeze,
}: {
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
      const page = layout.closest(".app-page");
      if (!page) return;
      // Keep the full action when it fits above the expanded step.
      const room = page.getBoundingClientRect().bottom - edge;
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
  practice,
}: {
  study: Study;
  onStep: (n: number) => void;
  run: () => void;
  back: () => void;
  practice?: (i: number, setup: string) => void;
}) {
  const { step, play: p } = study;
  const at = step !== undefined ? p.steps[step] : undefined;
  const selected = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (study.step !== undefined && selected.current)
      revealStep(selected.current);
  }, [study]);
  const drill = validSetup(p.drill, p.count, false)
    ? summaries[p.drill]
    : undefined;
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
        <p className="replay-meta">{p.limit}</p>
      </Panel>
      <h2>Next time</h2>
      <p>{p.counter}</p>
      {practice && drill && (
        <>
          <p>{p.rep}</p>
          <Button onClick={() => practice(p.drill, `${p.count}s`)}>
            {drill.title}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </>
      )}
    </section>
  );
}
