import { Pause, Play as PlayIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Ruler, Sweater } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import type { JerseyColors } from "../../../src/core/jerseys";
import type { RuleFacts } from "../../../src/team/rules/facts";
import { endOf, PLAYS, type PlayCase, type PlayName, placeAt } from "./plays";

const round = (value: number) => Math.round(value * 100) / 100;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The mark that lights when the play is decided. */
const EDGES: Partial<Record<PlayName, string>> = {
  offside: "M-25.5-42.5V42.5",
  carrier: "M-25.5-42.5V42.5",
  tagup: "M-25.5-42.5V42.5",
  icing: "M-89-36.8V36.8",
  line: "M-89-3V3",
  crease: "M-89-4H-84.5A6 6 0 0 1-84.5 4H-89",
};
const LINE = { big: 0.32, normal: 0.42, small: 0.55 };
const PUCK = { big: 1, normal: 0.85, small: 1.5 };
const FLASH = { big: 0.5, normal: 1.3, small: 1.8 };
/** The smallest and largest jersey, and how it grows with the ice. */
const JERSEY = {
  big: [58, 96, 7.4],
  normal: [58, 96, 7.4],
  small: [34, 62, 14],
} as const;

/** A teammate in the color jersey, the other team in its light one. */
export const jerseysOf = (facts: RuleFacts | null | undefined) => ({
  us: facts?.us?.home,
  them: (facts?.them as JerseyColors | null | undefined)?.away ?? {
    primary: "#ffffff",
    secondary: "#3a444b",
  },
});

/** One play that runs once when it is seen, and is drawn again at every second it is moved to. */
export function usePlay(name: PlayName, first: number) {
  const play = PLAYS[name];
  const [chosen, choose] = useState(first);
  const one = play.cases[chosen] ?? (play.cases[0] as PlayCase);
  const end = endOf(play, one);
  const [second, setSecond] = useState(() => (still() ? end : 0));
  const [playing, setPlaying] = useState(false);
  const at = useRef(second);
  const seek = (next: number) => {
    at.current = next;
    setSecond(next);
  };
  const run = () => {
    if (!play.seconds) return;
    if (still()) return seek(end);
    if (at.current >= end - 0.02) seek(0);
    setPlaying(true);
  };
  const decided = one.call ?? one.ok ?? 0;
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last: number | undefined;
    const step = (now: number) => {
      const passed = last === undefined ? 0 : Math.min(60, now - last);
      last = now;
      // Slower where it is decided.
      const speed = Math.abs(at.current - decided) < 0.28 ? 0.45 : 0.9;
      at.current = Math.min(end, at.current + (passed / 1000) * speed);
      setSecond(at.current);
      if (at.current >= end) setPlaying(false);
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, decided, end]);
  return {
    name,
    play,
    one,
    chosen,
    second,
    end,
    playing,
    run,
    pause: () => setPlaying(false),
    seek: (next: number) => {
      setPlaying(false);
      seek(next);
    },
    choose: (next: number) => {
      const other = play.cases[next];
      if (!other) return;
      choose(next);
      seek(still() ? endOf(play, other) : 0);
      setPlaying(!still() && play.seconds > 0);
    },
  };
}
export type Playing = ReturnType<typeof usePlay>;

/** The rink with its lines, in feet. */
function Rink({ line }: { line: number }) {
  return (
    <>
      <rect x="-100" y="-42.5" width="200" height="85" rx="28" data-ice />
      {[-1, 1].map((end) => (
        <g key={end}>
          <g data-red strokeWidth={line}>
            <path d={`M${end * 89}-36.8V36.8`} />
            {[-22, 22].map((y) => (
              <g key={y} transform={`translate(${end * 69} ${y})`}>
                <circle r="15" />
                <path d="M-6-.9H-2M2-.9H6M-6 .9H-2M2 .9H6" />
                <circle r="1.1" data-dot />
              </g>
            ))}
          </g>
          <path
            data-crease
            strokeWidth={line * 0.8}
            d={`M${end * 89}-4H${end * 84.5}A6 6 0 0 ${end < 0 ? 1 : 0} ${end * 84.5} 4H${end * 89}`}
          />
          <path
            data-net
            strokeWidth={line}
            d={`M${end * 89}-3H${end * 91.2}Q${end * 92.6}-3 ${end * 92.6}-1.6V1.6Q${end * 92.6} 3 ${end * 91.2} 3H${end * 89}`}
          />
          <path
            data-blue
            strokeWidth={Math.max(1, line * 1.6)}
            d={`M${end * 25.5}-42.5V42.5`}
          />
          {[-22, 22].map((y) => (
            <circle key={y} cx={end * 20} cy={y} r="1.1" data-dot />
          ))}
        </g>
      ))}
      <path data-red strokeWidth={Math.max(1, line * 1.6)} d="M0-42.5V42.5" />
      <circle r="15" data-blue strokeWidth={line} />
      <circle r=".8" data-spot />
    </>
  );
}

const Boards = ({ line }: { line: number }) => (
  <rect
    x="-100"
    y="-42.5"
    width="200"
    height="85"
    rx="28"
    data-boards
    strokeWidth={line * 2}
  />
);

/** The play on its ice: jerseys, the puck, where each has been, and what decides it. */
export function RuleIce({
  drill,
  facts,
}: {
  drill: Playing;
  facts?: RuleFacts | null;
}) {
  const { name, play, one, second } = drill;
  const box = useRef<HTMLDivElement>(null);
  const [[wide, high], setSize] = useState([0, 0]);
  const rink = useId();
  const seen = useRef(false);
  const act = useRef(drill);
  act.current = drill;
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const size = new ResizeObserver(() =>
      setSize([node.clientWidth, node.clientHeight]),
    );
    const sight = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) act.current.pause();
        else if (!seen.current) {
          seen.current = true;
          act.current.run();
        }
      },
      { threshold: 0.4 },
    );
    size.observe(node);
    sight.observe(node);
    return () => {
      size.disconnect();
      sight.disconnect();
    };
  }, []);
  const scale = play.scale ?? "normal";
  const line = LINE[scale];
  const [x, y, w, h] = play.cam;
  // The cuts take a corner of the ice above and below.
  const lost = wide * 0.0875 * (scale === "small" ? 0.5 : 1);
  const foot = Math.max(0.01, Math.min(wide / w, (high - lost) / h));
  const left = (wide - w * foot) / 2 - x * foot;
  const top = (high - h * foot) / 2 - y * foot;
  const spot = ([a, b]: [number, number]) =>
    [round(left + a * foot), round(top + b * foot)] as const;
  const [least, most, grows] = JERSEY[scale];
  const size = Math.max(least, Math.min(most, foot * grows));
  const colors = jerseysOf(facts);
  const roads = [
    ...Object.entries(one.them ?? {}).map(([id, road]) => ({
      id,
      road,
      side: "them" as const,
    })),
    ...Object.entries(one.us ?? {}).map(([id, road]) => ({
      id,
      road,
      side: "us" as const,
    })),
  ];
  const trail = (road: NonNullable<PlayCase["puck"]>) =>
    [
      ...road.filter(([at]) => at < second).map(([, a, b]) => [a, b]),
      placeAt(road, second),
    ]
      .map(([a = 0, b = 0]) => `${round(a)},${round(b)}`)
      .join(" ");
  const called = !!one.call && second >= one.call - 0.001;
  const goesOn = !!one.ok && second >= one.ok - 0.001;
  const puck = one.puck && placeAt(one.puck, second);
  const { tag, zone } = one;
  const who = roads.find((road) => road.id === tag?.at);
  const tagged = tag &&
    second >= tag.from - 0.001 && {
      at: spot(
        who
          ? placeAt(who.road, second)
          : typeof tag.at === "string"
            ? [0, 0]
            : tag.at,
      ),
      away: who ? size * 0.52 : 0,
    };
  const above = tagged && tagged.at[1] - tagged.away - 36 > wide * 0.06;
  return (
    <div
      ref={box}
      className="parts-play__play"
      role="img"
      aria-label={[one.name, tag?.says, zone?.name].filter(Boolean).join(". ")}
      data-called={called || undefined}
      data-ok={goesOn || undefined}
    >
      {wide > 0 && (
        <>
          <svg
            aria-hidden="true"
            viewBox={`${round(-left / foot)} ${round(-top / foot)} ${round(wide / foot)} ${round(high / foot)}`}
          >
            <Rink line={line} />
            {zone && (
              <>
                <clipPath id={rink}>
                  <rect x="-100" y="-42.5" width="200" height="85" rx="28" />
                </clipPath>
                <rect
                  data-zone
                  clipPath={`url(#${rink})`}
                  x={zone.box[0]}
                  y={zone.box[1]}
                  width={zone.box[2]}
                  height={zone.box[3]}
                />
              </>
            )}
            <Boards line={line} />
            {(called || goesOn) && EDGES[name] && (
              <path data-flash strokeWidth={FLASH[scale]} d={EDGES[name]} />
            )}
            {roads.map(({ id, road, side }) => (
              <polyline
                key={id}
                data-road={side}
                strokeWidth={line * 1.5}
                points={trail(road)}
              />
            ))}
            {one.puck && (
              <polyline
                data-road="puck"
                strokeWidth={line}
                points={trail(one.puck)}
              />
            )}
            {(!play.seconds || called) &&
              one.dots?.map(([a, b]) => (
                <circle
                  key={`${a}:${b}`}
                  data-light
                  cx={a}
                  cy={b}
                  r={scale === "small" ? 8 : 5}
                />
              ))}
            {puck && (
              <circle
                data-puck
                cx={round(puck[0])}
                cy={round(puck[1])}
                r={round(Math.max(PUCK[scale], 5 / foot))}
              />
            )}
          </svg>
          {roads.map(({ id, road, side }) => {
            const [a, b] = spot(placeAt(road, second));
            return (
              <span
                key={id}
                className="parts-play__shirt"
                style={{
                  inlineSize: size,
                  transform: `translate(${a}px, ${b}px) translate(-50%, -50%)`,
                }}
              >
                <Sweater number={id} colors={colors[side]} />
              </span>
            );
          })}
          {zone && (
            <Label
              at={spot([
                zone.box[0] + zone.box[2] / 2,
                zone.box[1] + zone.box[3] / 2,
              ])}
              kind="zone"
              wide={wide}
            >
              {zone.name}
            </Label>
          )}
          {tag && tagged && (
            <Label
              at={[
                tagged.at[0],
                who
                  ? above
                    ? tagged.at[1] - tagged.away - 18
                    : tagged.at[1] + size * 0.55 + 20
                  : tagged.at[1],
              ]}
              kind="tag"
              wide={wide}
            >
              {tag.says}
            </Label>
          )}
        </>
      )}
    </div>
  );
}

/** Words on the ice, centered on a place and never past its edge. */
function Label({
  at: [a, b],
  kind,
  wide,
  children,
}: {
  at: readonly [number, number];
  kind: "zone" | "tag";
  wide: number;
  children: ReactNode;
}) {
  return (
    <b
      aria-hidden
      data-kind={kind}
      style={{
        insetBlockStart: b,
        insetInlineStart: `clamp(var(--half) + 10px, ${a}px, ${wide}px - var(--half) - 10px)`,
        ["--half" as string]: `${String(children).length * 0.29}rem`,
      }}
    >
      {children}
    </b>
  );
}

/** The play's time: play and pause, a ruler to drag, and what happens when. */
/** A mark's word stands before it, unless the mark before is too near for that. */
const crowded = (at: number, before: number | undefined, seconds: number) =>
  before !== undefined && (at - before) / seconds < 0.25 && at / seconds < 0.75;

export function PlayRuler({ drill }: { drill: Playing }) {
  const { play, one, second, playing } = drill;
  if (!play.seconds) return null;
  const marks = one.marks ?? [];
  return (
    <div className="parts-play__time">
      <button
        type="button"
        aria-label={playing ? "Pause" : "Play"}
        onClick={playing ? drill.pause : drill.run}
      >
        {playing ? <Pause aria-hidden /> : <PlayIcon aria-hidden />}
      </button>
      <Ruler
        label={one.name}
        min={0}
        max={play.seconds}
        step={0.1}
        ticks={0.5}
        value={Math.round(second * 10) / 10}
        onSeek={drill.seek}
      />
      <ol>
        {marks.map(([at, name], index) => (
          <li
            key={name}
            data-left={
              (at / play.seconds > 0.25 &&
                !crowded(at, marks[index - 1]?.[0], play.seconds)) ||
              undefined
            }
            style={{ insetInlineStart: `${(at / play.seconds) * 100}%` }}
          >
            {name}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function PlayCases({ drill }: { drill: Playing }) {
  const { cases } = drill.play;
  if (cases.length < 2) return null;
  return (
    <Slab
      className="parts-play__cases"
      label="Play"
      buttons
      options={cases.map((one, index) => ({
        value: String(index),
        label: one.name,
      }))}
      value={String(drill.chosen)}
      onChange={(next) => drill.choose(Number(next))}
    />
  );
}
