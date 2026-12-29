import {
  type CSSProperties,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Roll, Sweater } from "../../../../packages/ui/src";
import { intoView } from "../../../../packages/ui/src/in-view";
import type { RiverStep, Stream } from "../../../../src/team/coaching/rivers";
import { FilmStyles } from "../film/styles";
import {
  type Course,
  course,
  type Drawing,
  drawn,
  lanes,
  type Spot,
  small,
} from "./course";
import css from "./river.css?url";
import { useRuns, useWhole } from "./runs";

const TEAL = { primary: "#12e8ca", secondary: "#07262a" };

type Shared = {
  /** The step the player is on. It alone has their sweater. */
  current?: string;
  number?: string;
  /** Every step that is done, of all the streams. */
  done: ReadonlySet<string>;
};

const isCurrent = ({ step }: RiverStep, current?: string) =>
  step.id === current;

/** What a step looks like on its line: two strokes across it are done, the head
 * of an arrow is open, a short stroke is ahead. `along` turns it to the right. */
function Mark({
  row,
  x,
  y,
  along = false,
}: {
  row: RiverStep;
  x: number;
  y: number;
  along?: boolean;
}) {
  const d = {
    done: along ? "M-2.5 -4.5V4.5M2.5 -4.5V4.5" : "M-12 -5H12M-12 5H12",
    open: along ? "M-4 -6 7 0 -4 6Z" : "M-13 -10H13L0 12Z",
    ahead: along ? "M0 -3V3" : "M-7 0H7",
  }[row.state];
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d={d} data-mark={row.step.id} data-state={row.state} />
    </g>
  );
}

function Lines({
  drawing: { points, ways },
  rows,
  current,
  done,
  along,
}: Omit<Shared, "number"> & {
  drawing: Drawing;
  rows: Course["rows"];
  along?: boolean;
}) {
  return (
    <>
      {ways.map(({ key, d, after }) => (
        <path
          key={key}
          d={d}
          className={
            after === undefined ? "hone-river__in" : "hone-river__ahead"
          }
        />
      ))}
      {ways.map(({ key, d, after }) =>
        // The line into the stream is behind the player with its first step.
        done.has(after ?? key.slice(1)) ? (
          <path
            key={key}
            d={d}
            data-way={key}
            data-after={after ?? ""}
            pathLength={1}
            className="hone-river__done"
          />
        ) : null,
      )}
      {rows.map((row, i) => {
        const at = points[i];
        return (
          at &&
          !isCurrent(row, current) && (
            <Mark key={row.step.id} row={row} {...at} along={along} />
          )
        );
      })}
    </>
  );
}

const Me = ({
  number,
  at,
  small: little = false,
}: {
  number?: string;
  at: { x: number; y: number };
  small?: boolean;
}) => (
  <span
    className="hone-river__me"
    data-small={little || undefined}
    style={{ insetInlineStart: at.x, insetBlockStart: at.y }}
  >
    <Sweater number={number} colors={TEAL} />
  </span>
);

const stepName = ({ steps }: Stream, id: string) =>
  steps.find((row) => row.step.id === id)?.step.name;

const SAID = { done: "Done", open: "Open", ahead: "Ahead" };

/** A stream that stands open: its line down the ice, a step to a row. */
function Ice({
  stream,
  current,
  number,
  shown,
  wide,
  onStep,
  onStream,
  from,
  done,
}: Shared & {
  stream: Stream;
  shown?: string;
  wide: boolean;
  onStep: (id: string) => void;
  onStream: (id: string) => void;
  /** The stream another step belongs to. */
  from: (step: string) => Stream | undefined;
}) {
  const plan = useMemo(() => course(stream), [stream]);
  const list = useRef<HTMLOListElement>(null);
  const [room, setRoom] = useState(() => guess(plan, wide));
  const roomy = room.width >= 512;
  // The names may take more than one line, so the line follows where they are.
  useLayoutEffect(() => {
    const own = list.current;
    if (!own) return;
    const read = () => {
      const next = {
        width: own.clientWidth,
        height: own.clientHeight,
        spots: [...own.children].map((row): Spot => {
          const li = row as HTMLElement;
          const step = li.lastElementChild as HTMLElement;
          const inlet =
            li.childElementCount > 1
              ? (li.firstElementChild as HTMLElement)
              : undefined;
          return {
            y: li.offsetTop + step.offsetTop + step.offsetHeight / 2,
            tall: step.offsetHeight,
            ...(inlet && {
              inlet: li.offsetTop + inlet.offsetTop + inlet.offsetHeight / 2,
            }),
          };
        }),
      };
      setRoom((now) =>
        JSON.stringify(now) === JSON.stringify(next) ? now : next,
      );
    };
    read();
    const watch = new ResizeObserver(read);
    for (const part of [own, ...own.children]) watch.observe(part);
    return () => watch.disconnect();
  }, []);
  const drawing = drawn(plan, room.spots, room.height, roomy);
  const { names } = lanes(plan, roomy);
  const mine = plan.rows.findIndex((row) => isCurrent(row, current));
  const at = drawing.points[mine];
  const tall = room.spots[mine]?.tall ?? 56;
  const ice = useRef<HTMLDivElement>(null);
  useRuns(ice, stream, done, at);
  return (
    <div
      ref={ice}
      className="hone-river__ice"
      style={{ "--names": `${names}px` } as CSSProperties}
    >
      {at && (
        <span
          className="hone-river__slab"
          style={{ insetBlockStart: at.y - tall / 2, blockSize: tall }}
        />
      )}
      <svg
        className="hone-river__lines"
        width="100%"
        height={room.height}
        aria-hidden="true"
        focusable="false"
      >
        <Lines
          drawing={drawing}
          rows={plan.rows}
          current={current}
          done={done}
        />
      </svg>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops the role where the list has no markers. */}
      <ol ref={list} role="list" aria-label={stream.name}>
        {plan.rows.map((row) => {
          const { step, state } = row;
          const here = isCurrent(row, current);
          return (
            <li key={step.id}>
              {row.from.map((id) => {
                const other = from(id);
                return (
                  other && (
                    <button
                      key={id}
                      type="button"
                      className="hone-river__from"
                      onClick={() => onStream(other.id)}
                    >
                      <span className="sr-only">
                        {`After ${stepName(other, id)}, `}
                      </span>
                      {other.name}
                    </button>
                  )
                );
              })}
              <button
                type="button"
                className="hone-river__step"
                data-step={step.id}
                data-state={here ? "here" : state}
                data-shown={step.id === shown || undefined}
                aria-current={here ? "step" : undefined}
                onClick={() => onStep(step.id)}
              >
                <span>{step.name}</span>
                <span className="sr-only">
                  {here
                    ? state === "done"
                      ? "Focus, done"
                      : "Focus"
                    : SAID[state]}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {at && <Me number={number} at={at} />}
    </div>
  );
}

/** Where the rows will be before they are measured. */
function guess({ rows }: Course, wide: boolean) {
  let height = 0;
  const spots = rows.map((row): Spot => {
    const above = row.from.length * 44;
    height += above + 56;
    return {
      y: height - 28,
      tall: 56,
      ...(above && { inlet: height - 56 - above / 2 }),
    };
  });
  return { width: wide ? 700 : 390, height, spots };
}

/** A stream that is closed: its name, how far it is, what is open, and its line
 * small. */
function Shut({ stream, current, number, done }: Shared & { stream: Stream }) {
  const plan = useMemo(() => course(stream), [stream]);
  const drawing = useMemo(() => small(plan), [plan]);
  const ref = useRef<HTMLSpanElement>(null);
  const mine = plan.rows.findIndex((row) => isCurrent(row, current));
  const at = drawing.points[mine];
  useRuns(ref, stream, done, at);
  const open = stream.steps.filter((row) => row.state === "open");
  const next = plan.rows[mine]?.step ?? stream.next;
  const more = open.filter((row) => row.step !== next).length;
  return (
    <>
      {next && (
        <span className="hone-river__next">
          <span>{next.name}</span>
          {more > 0 && (
            <>
              {" "}
              <span>and {more} more</span>
            </>
          )}
        </span>
      )}
      <span ref={ref} className="hone-river__small">
        <svg
          width={drawing.width}
          height={drawing.height}
          aria-hidden="true"
          focusable="false"
        >
          <Lines
            drawing={drawing}
            rows={plan.rows}
            current={current}
            done={done}
            along
          />
        </svg>
        {at && <Me number={number} at={at} small />}
      </span>
    </>
  );
}

/** How far a stream is. One that nobody has begun says how long it is. */
const Count = ({ stream: { done, steps } }: { stream: Stream }) => (
  <span className="hone-river__count">
    {done ? (
      <>
        <Roll value={done} /> of {steps.length}
      </>
    ) : (
      `${steps.length} ${steps.length === 1 ? "step" : "steps"}`
    )}
  </span>
);

function Row({
  stream,
  stands,
  turn,
  onStep,
  onStream,
  from,
  shown,
  wide,
  ...shared
}: Shared & {
  stream: Stream;
  stands: boolean;
  turn: () => void;
  shown?: string;
  wide: boolean;
  onStep: (id: string) => void;
  onStream: (id: string) => void;
  from: (step: string) => Stream | undefined;
}) {
  const head = useRef<HTMLSpanElement>(null);
  useWhole(head, stream);
  return (
    <li data-stream={stream.id} data-open={stands || undefined}>
      <h2>
        <button
          type="button"
          className="hone-river__head"
          aria-expanded={stands}
          onClick={turn}
        >
          <span ref={head} className="hone-river__name">
            {stream.name}
          </span>
          <Count stream={stream} />
          {!stands && <Shut {...shared} stream={stream} />}
        </button>
      </h2>
      {stands && (
        <Ice
          {...shared}
          stream={stream}
          shown={shown}
          wide={wide}
          onStep={onStep}
          onStream={onStream}
          from={from}
        />
      )}
    </li>
  );
}

/** Every stream of a player, from the one they are in on. */
export function River({
  streams,
  open,
  onOpen,
  current,
  number,
  ...rest
}: Pick<Shared, "current" | "number"> & {
  streams: Stream[];
  /** The streams that stand open. */
  open: readonly string[];
  onOpen: (ids: string[]) => void;
  /** The step that is shown beside the river. */
  shown?: string;
  wide: boolean;
  onStep: (id: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  // The stream they came for is the first, else the one they are in. Nothing
  // moves later.
  const [first] = useState(() =>
    open.length === 1
      ? open[0]
      : streams.find((s) => s.steps.some((r) => isCurrent(r, current)))?.id,
  );
  const ordered = [...streams].sort(
    (a, b) => Number(b.id === first) - Number(a.id === first),
  );
  const all = streams.flatMap((s) => s.steps);
  const done = new Set(
    all.flatMap((row) => (row.state === "done" ? [row.step.id] : [])),
  );
  const show = (id: string) => {
    if (!open.includes(id)) onOpen([...open, id]);
    requestAnimationFrame(() => {
      const stream = list.current?.querySelector<HTMLElement>(
        `[data-stream="${CSS.escape(id)}"]`,
      );
      if (!stream) return;
      intoView(stream);
      stream
        .querySelector<HTMLElement>("button")
        ?.focus({ preventScroll: true });
    });
  };
  return (
    <div className="hone-river">
      <FilmStyles href={css} />
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops the role where the list has no markers. */}
      <ul ref={list} role="list">
        {ordered.map((stream) => {
          const stands = open.includes(stream.id);
          return (
            <Row
              key={stream.id}
              {...rest}
              current={current}
              number={number}
              done={done}
              stream={stream}
              stands={stands}
              turn={() =>
                onOpen(
                  stands
                    ? open.filter((id) => id !== stream.id)
                    : [...open, stream.id],
                )
              }
              onStream={show}
              from={(id) =>
                streams.find((s) => s.steps.some((row) => row.step.id === id))
              }
            />
          );
        })}
      </ul>
    </div>
  );
}
