import { Play } from "lucide-react";
import {
  memo,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button, flip, useReducedMotion } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  printLabel,
  printNumber,
} from "../../../../src/team/coaching/replay-print";
import { Still } from "./clips-list";
import {
  type Kind,
  kinds,
  readFilter,
  reviewEvents,
  type View,
  viewEvents,
  writeFilter,
} from "./event-filter";
import {
  atEvent,
  inWindow,
  jumpId,
  shiftDetail,
  shiftWindow,
} from "./game-log";
import { Span } from "./ice-map";
import { Estimates, ShiftBar, type ShiftDesk } from "./shift-bar";
import { eventSign } from "./signs";
import { stillName } from "./still-name";
import { type Jump, replayClock } from "./timeline";
import type { Desk } from "./use-desk";
import { useWide } from "./use-wide";

export type EventsDesk = ShiftDesk &
  Pick<
    Desk,
    | "id"
    | "highlights"
    | "eventFilter"
    | "setEventFilter"
    | "observations"
    | "showPlayer"
    | "shirt"
    | "skater"
    | "mine"
    | "scope"
    | "current"
    | "pick"
    | "watch"
  > & { state: Pick<Desk["state"], "seconds" | "playing"> };

/** Everything that happened in the film, by kind and by whose it is. */
export function EventsPanel({ desk }: { desk: EventsDesk }) {
  const { log, scope, shift, eventFilter, setEventFilter } = desk;
  const { kind, view: chosen } = readFilter(eventFilter);
  const shirt = desk.showPlayer ? desk.shirt : undefined;
  const observations = desk.showPlayer ? desk.observations : undefined;
  const shifts = log.shifts.some((entry) => entry.shift !== undefined);
  const seen = shirt !== undefined && !!observations?.length;
  const offered = useMemo(
    () => ({
      game: true,
      mine: viewEvents(log, "mine", scope).length > 0,
      ice: shifts,
      visible: seen,
    }),
    [log, scope, shifts, seen],
  );
  // One shift is a part of "My shifts", from wherever it was chosen.
  const asked = offered[chosen] ? chosen : "game";
  const view = asked === "game" && shift !== undefined ? "ice" : asked;
  const feed = useMemo(
    () => viewEvents(log, asked, scope, observations, shirt),
    [log, asked, scope, observations, shirt],
  );
  const items = useMemo(
    () =>
      reviewEvents(
        log,
        writeFilter({ kind, view: asked }),
        scope,
        observations,
        shirt,
      ),
    [log, kind, asked, scope, observations, shirt],
  );
  const shown = useMemo(
    () =>
      kinds.filter(
        ({ id, test }) =>
          id === "all" || id === kind || log.entries.some((e) => test(e)),
      ),
    [log, kind],
  );
  const list = useRef<HTMLOListElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  function change(next: { kind?: Kind; view?: View }) {
    // A saved view that is not on offer right now is kept.
    const to = { kind, view: chosen, ...next };
    flip(list.current?.children ?? [], () =>
      flushSync(() => {
        if (next.view === "game" && shift !== undefined)
          desk.chooseShift(undefined);
        setEventFilter(writeFilter(to));
      }),
    );
    const count = list.current?.querySelectorAll("[data-event]").length ?? 0;
    if (said.current && count)
      said.current.textContent = count === 1 ? "1 event" : `${count} events`;
  }
  const lit = useLit(items, desk);
  // The film's clock draws this list again for every frame: a row is drawn
  // only when it lights or goes out.
  const latest = useRef(desk.pick);
  useLayoutEffect(() => {
    latest.current = desk.pick;
  });
  const [press] = useState(() => (jump: Jump) => latest.current(jump));
  useKeepInView(list, lit, desk.state.playing);
  if (!log.entries.length) return null;

  const number = desk.skater?.number;
  const whose =
    number === undefined || number === desk.mine
      ? "My shifts"
      : `#${number}’s shifts`;
  const options = [
    { value: "game" as const, label: "Game" },
    { value: "mine" as const, label: "My plays" },
    { value: "ice" as const, label: whose },
    ...(seen
      ? [
          {
            value: "visible" as const,
            label: `#${printNumber(shirt)} in view`,
            say: `${printLabel(shirt)} in view`,
          },
        ]
      : []),
  ].filter(({ value }) => offered[value] || value === view);
  const longest = Math.max(
    1,
    ...items.map((e) => (e.control && e.end ? e.end - e.at : 0)),
  );
  const row = (entry: Jump) => (
    <EventRow
      key={jumpId(entry)}
      entry={entry}
      id={desk.id}
      highlights={desk.highlights}
      pick={press}
      lit={entry === lit}
      longest={longest}
    />
  );
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: buttons, not a form */}
      <div className="hone-events__kinds" role="group" aria-label="Show">
        {shown.map(({ id, name, test }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === kind}
            aria-label={`${name}, ${feed.filter((e) => test(e)).length}`}
            onClick={() => change({ kind: id })}
          >
            <b>{feed.filter((e) => test(e)).length}</b>
            {name}
          </button>
        ))}
      </div>
      {options.length > 1 && (
        <Slab
          label="Whose"
          options={options}
          value={view}
          onChange={(next) => change({ view: next })}
        />
      )}
      {(view === "ice" || shift !== undefined) && (
        <div className="hone-events__shifts">
          <ShiftBar desk={desk} leave={false} />
          {scope && !desk.running && (
            <Button variant="primary" onClick={desk.watch}>
              <Play size={17} aria-hidden /> Watch shift,{" "}
              {replayClock(scope.start)}–{replayClock(scope.end)}
            </Button>
          )}
          <Estimates groups={desk.groups} />
        </div>
      )}
      <ol className="hone-room__rows hone-events__list" ref={list}>
        {view === "ice" && !scope ? (
          <ByShift desk={desk} items={items} row={row} />
        ) : (
          items.map(row)
        )}
      </ol>
      {!items.length && (
        <p className="hone-events__none">
          {kind === "all" && scope
            ? "No reviewed plays during this shift."
            : kind === "all" && view === "ice"
              ? "No reviewed plays during these shifts."
              : kind === "all" && view === "visible"
                ? "No events with this jersey in view."
                : "Nothing like that in this film."}
        </p>
      )}
      <p className="sr-only" role="status" ref={said} />
    </>
  );
}

/** Each shift as a chapter, with what happened in it below. */
function ByShift({
  desk,
  items,
  row,
}: {
  desk: EventsDesk;
  items: Jump[];
  row(entry: Jump): ReactNode;
}) {
  const { log, chooseShift } = desk;
  const parts = log.shifts.flatMap((entry) => {
    const number = entry.shift;
    if (number === undefined) return [];
    const span = shiftWindow(entry, Infinity);
    // A shift that was not timed holds no events.
    return {
      start: entry.at,
      end: entry.at,
      ...span,
      timed: !!span,
      entry,
      number,
    };
  });
  const longest = Math.max(1, ...parts.map(({ start, end }) => end - start));
  // Shifts that overlap share what happened: the first of them shows it.
  const left = new Set(items);
  return parts.map(({ entry, number, start, end, timed }) => {
    const own = [...left].filter((item) => inWindow(item, { start, end }));
    for (const item of own) left.delete(item);
    const detail = shiftDetail(log, { ...entry, detail: undefined });
    return [
      <li key={jumpId(entry)} className="hone-events__shift">
        <Span
          start={start}
          share={timed ? (end - start) / longest : undefined}
          detail={[`Shift ${number + 1}`, detail].filter(Boolean).join(", ")}
          press={() => chooseShift(number)}
        >
          {timed ? replayClock(end - start) : "No time"}
        </Span>
      </li>,
      ...own.map(row),
    ];
  });
}

const EventRow = memo(function EventRow({
  entry,
  id,
  highlights,
  pick,
  lit,
  longest,
}: {
  entry: Jump;
  id: EventsDesk["id"];
  highlights: EventsDesk["highlights"];
  pick(jump: Jump): void;
  lit: boolean;
  longest: number;
}) {
  const key = useId();
  const at = atEvent(entry);
  if (entry.control && entry.end !== undefined)
    return (
      <li data-event className="hone-events__held" data-side={entry.control}>
        <Span
          start={at}
          share={(entry.end - at) / longest}
          detail={entry.name}
          current={lit}
          press={() => pick(entry)}
        >
          {(entry.end - at).toFixed(1)} s
        </Span>
      </li>
    );
  const still = stillName(entry, id, highlights);
  const sign = eventSign(entry);
  const big = !!still && ["goal", "save"].includes(entry.highlight?.kind ?? "");
  return (
    <li data-event>
      <button
        type="button"
        className={`hone-room__row hone-events__event${big ? " hone-events__event--big" : ""}`}
        data-jump={jumpId(entry)}
        aria-current={lit || undefined}
        aria-labelledby={`${key}-name`}
        aria-describedby={`${key}-more`}
        onClick={() => pick(entry)}
      >
        <Still
          film={{ id }}
          at={at}
          name={still}
          sign={big ? undefined : sign}
          wide={big}
        >
          {big ? (
            <>
              {sign}
              {entry.name} <time>{replayClock(at)}</time>
            </>
          ) : (
            replayClock(at)
          )}
        </Still>
        <span className="hone-room__row-words">
          <b id={`${key}-name`} className={big ? "sr-only" : undefined}>
            {entry.name}
          </b>
          {entry.detail && <small>{entry.detail}</small>}
        </span>
        {!big && (
          <span className="hone-events__sign" aria-hidden>
            {sign}
          </span>
        )}
        <span id={`${key}-more`} hidden>
          {[entry.detail, replayClock(at)].filter(Boolean).join(", ")}
        </span>
      </button>
    </li>
  );
});

/** The one the film is at: the last that began, or the one just pressed while
 * the film still runs up to it. */
function useLit(items: Jump[], { state, current }: EventsDesk) {
  const pressed = items.find((entry) => jumpId(entry) === current);
  if (pressed && state.seconds <= atEvent(pressed) + 0.1) return pressed;
  return items.findLast((entry) => atEvent(entry) <= state.seconds + 0.1);
}

function useKeepInView(
  list: React.RefObject<HTMLOListElement | null>,
  lit: Jump | undefined,
  playing: boolean,
) {
  const wide = useWide();
  const calm = useReducedMotion();
  const id = lit && jumpId(lit);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another event moves the list.
  useEffect(() => {
    if (!playing || !wide || id === undefined) return;
    // Whoever points at the list reads it: leave it where it is.
    if (list.current?.matches(":hover")) return;
    list.current?.querySelector("[aria-current]")?.scrollIntoView({
      block: "nearest",
      behavior: calm ? "auto" : "smooth",
    });
  }, [id]);
}
