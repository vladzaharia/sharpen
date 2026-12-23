import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type CSSProperties,
  memo,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Crest,
  type CrestTeam,
  Sweater,
  type SweaterColors,
  useMotion,
} from "../../../packages/ui/src";
import { feel } from "./feel";
import { carAt, type Night, type Scenery, sceneryOf } from "./road-map";

/** Drawn 150 high, 11 to a minute, on the ground at 112. */
const HEIGHT = 150;
const MINUTE = 11;
const GROUND = 112;
const x = (minute: number) => minute * MINUTE;
const put = (at: number, y: number) =>
  ({ "--at": at, "--y": y }) as CSSProperties;

function Tree({ at, tall: h }: { at: number; tall: number }) {
  const a = x(at);
  return (
    <>
      <path
        className="device-road__tree"
        d={`M${a} ${GROUND}V${GROUND - h * 0.2}H${a - h * 0.3}L${a + 2} ${GROUND - h}L${a + h * 0.34} ${GROUND - h * 0.2}H${a + 4}V${GROUND}Z`}
      />
      <path
        className="device-road__snow"
        d={`M${a + 2} ${GROUND - h}L${a + 2 + h * 0.13} ${GROUND - h * 0.68}L${a + 2} ${GROUND - h * 0.74}L${a + 2 - h * 0.12} ${GROUND - h * 0.68}Z`}
      />
    </>
  );
}
const Lamp = ({ at }: { at: number }) => (
  <g className="device-road__lamp" transform={`translate(${x(at)})`}>
    <path d={`M-1.5 44H15.5V47H1.500V${GROUND}H-1.500Z`} />
    <path className="device-road__lit" d="M7 47H18V51H7Z" />
  </g>
);
const House = ({ at }: { at: number }) => (
  <g transform={`translate(${x(at)})`}>
    <path className="device-road__wall" d={`M0 58H124V${GROUND}H0Z`} />
    <path className="device-road__snow" d="M-10 62L40 26H92L134 62Z" />
    <path className="device-road__roof" d="M2 62L43 33H89L122 62Z" />
    <path
      className="device-road__lit"
      d={`M12 70H23V90H12ZM25 70H36V90H25ZM50 68H72V${GROUND}H50Z`}
    />
    <path className="device-road__door" d={`M84 72H116V${GROUND}H84Z`} />
    <path
      className="device-road__wall"
      d="M84 80H116V81.6H84ZM84 88H116V89.6H84ZM84 96H116V97.6H84ZM84 104H116V105.6H84ZM96 20H108V42H96Z"
    />
    <path className="device-road__snow" d="M94 16H110V21H94Z" />
  </g>
);
const Net = ({ at, side }: { at: number; side: 1 | -1 }) => (
  <g transform={`translate(${at}) scale(${side} 1)`} fill="none">
    <path className="device-road__mesh" d="M0 90H25M0 97H25M0 104H25" />
    <path className="device-road__post" d={`M0 ${GROUND - 4}V84H22L30 108`} />
  </g>
);

function Rink({ rink, room, ice, name }: Scenery & { name?: string }) {
  const [a, b] = rink.map(x) as [number, number];
  const [c, d] = ice.map(x) as [number, number];
  const on = (share: number) => c + (d - c) * share;
  const glass = Math.max(2, Math.round((d - c) / 32));
  return (
    <>
      <path
        className="device-road__hall"
        d={`M${a} ${GROUND}V24L${a + 34} 12H${b - 34}L${b} 24V${GROUND}Z`}
      />
      <path
        className="device-road__snow"
        d={`M${a - 6} 27L${a + 33} 10H${b - 33}L${b + 6} 27V21L${b - 32} 5H${a + 32}L${a - 6} 21Z`}
      />
      <path
        className="device-road__lit"
        d={`M${a + 5} 50H${a + 17}V${GROUND}H${a + 5}ZM${a + 19} 50H${a + 31}V${GROUND}H${a + 19}Z`}
      />
      {room && <Room from={x(room[0])} to={x(room[1])} name={name} />}
      <path className="device-road__ice" d={`M${c} 30H${d}V${GROUND}H${c}Z`} />
      <path className="device-road__shade" d={`M${c} 30H${d}V40H${c}Z`} />
      <path
        className="device-road__glass"
        d={`M${c} 61.8H${d}${Array.from({ length: glass + 1 }, (_, i) => `M${on(i / glass)} 62V98`).join("")}`}
      />
      <path className="device-road__boards" d={`M${c} 97H${d}V108H${c}Z`} />
      <path
        className="device-road__blue"
        d={`M${c} 97H${d}V99.4H${c}ZM${on(0.34) - 3.5} 97h7v11h-7ZM${on(0.66) - 3.5} 97h7v11h-7Z`}
      />
      <path className="device-road__kick" d={`M${c} 108H${d}V112H${c}Z`} />
      <path className="device-road__red" d={`M${on(0.5) - 3} 97h6v11h-6Z`} />
      <Net at={on(0.05)} side={1} />
      <Net at={on(0.95)} side={-1} />
      <path
        className="device-road__board"
        d={`M${on(0.5) - 34} 34h68v24h-68ZM${on(0.5) - 30} 28h2v8h-2ZM${on(0.5) + 28} 28h2v8h-2Z`}
      />
    </>
  );
}
function Room({ from, to, name }: { from: number; to: number; name?: string }) {
  const wide = to - from;
  return (
    <>
      <path
        className="device-road__room"
        d={`M${from} 30H${to}V${GROUND}H${from}Z`}
      />
      <path
        className="device-road__shade"
        d={`M${from} 30H${to}V37H${from}Z`}
      />
      <path className="device-road__roof" d={`M${from} 41H${to}V44H${from}Z`} />
      <path
        className="device-road__bench"
        d={`M${from + 6} 90H${to - 6}V96H${from + 6}Z${[0.08, 0.36, 0.64, 0.92].map((at) => `M${from + wide * at} 96h5V${GROUND}h-5Z`).join("")}`}
      />
      {name && (
        <text className="device-road__name" x={from + 4} y={86}>
          {name}
        </text>
      )}
    </>
  );
}

const PEAKS = [
  58, 34, 70, 42, 82, 50, 64, 30, 76, 46, 60, 38, 72, 52, 80, 40, 62, 34,
];
const STARS = [
  [90, 22],
  [240, 40],
  [390, 16],
  [560, 34],
  [700, 20],
  [860, 44],
  [1010, 18],
  [1180, 36],
  [1330, 24],
  [1500, 38],
  [1650, 20],
];
const FAR = PEAKS.length * 96;
const RIDGE = `M0 ${GROUND}${PEAKS.map((h, i) => `L${i * 96 + 48} ${GROUND - h}L${i * 96 + 96} ${GROUND - 16 - ((i * 7) % 12)}`).join("")}V${GROUND}Z`;
const CAPS = PEAKS.map((h, i) =>
  h > 56
    ? `M${i * 96 + 48} ${GROUND - h}l12 ${h * 0.24}l-8 -3l-5 5l-6 -5l-7 4z`
    : "",
).join("");

const Far = memo(function Far({ scale }: { scale: number }) {
  return (
    <svg
      viewBox={`0 0 ${FAR} ${HEIGHT}`}
      width={FAR * scale}
      height={HEIGHT * scale}
      aria-hidden="true"
    >
      <path className="device-road__ridge" d={RIDGE} />
      <path className="device-road__cap" d={CAPS} />
      <path
        className="device-road__star"
        d={STARS.map(([a, b]) => `M${a} ${b}h3v3h-3Z`).join("")}
      />
    </svg>
  );
});

/** Everything that stands still along the road, with the ruler under it. */
const Near = memo(function Near({
  night,
  scale,
  room,
  clock,
}: {
  night: Night;
  scale: number;
  room?: string;
  clock: (minute: number) => string;
}) {
  const scenery = sceneryOf(night);
  const { rink, sign } = scenery;
  const [from, to] = rink;
  const wide = x(night.length);
  const first = new Date(night.zero).getUTCMinutes();
  const minutes = Array.from({ length: Math.floor(night.length) }, (_, i) => i);
  const ticks = (every: (minute: number) => boolean, tall: number) =>
    minutes
      .filter((minute) => every(first + minute))
      .map((minute) => `M${x(minute)} ${GROUND + 18}v${tall}`)
      .join("");
  const dashes = minutes.filter(
    (minute) =>
      minute % 2 === 0 &&
      night.leave !== undefined &&
      minute > night.leave - 1 &&
      (minute < from - 1 ||
        (night.back !== undefined && minute > to && minute < night.back)),
  );
  const letters = 14 / scale;
  return (
    <svg
      viewBox={`0 0 ${wide} ${HEIGHT}`}
      width={wide * scale}
      height={HEIGHT * scale}
      aria-hidden="true"
    >
      {scenery.trees.map(([at, tall]) => (
        <Tree key={at} at={at} tall={tall} />
      ))}
      {scenery.lamps.map((at) => (
        <Lamp key={at} at={at} />
      ))}
      {scenery.houses.map((at) => (
        <House key={at} at={at} />
      ))}
      {sign !== undefined && (
        <g transform={`translate(${x(sign)})`}>
          <path className="device-road__pole" d={`M0 60H3V${GROUND}H0Z`} />
          <rect
            className="device-road__sign"
            x="-9"
            y="44"
            width="21"
            height="21"
            rx="3"
          />
          <text className="device-road__parking" x="1.5" y="60">
            P
          </text>
        </g>
      )}
      <Rink {...scenery} name={room} />
      <path
        className="device-road__asphalt"
        d={`M0 ${GROUND}H${wide}V${GROUND + 18}H0Z`}
      />
      <path
        className="device-road__snow"
        d={`M0 ${GROUND - 2.5}H${x(from)}V${GROUND + 1.5}H0ZM${x(to)} ${GROUND - 2.5}H${wide}V${GROUND + 1.5}H${x(to)}Z`}
      />
      <path
        className="device-road__black"
        d={`M0 ${GROUND + 18}H${wide}V${HEIGHT}H0Z`}
      />
      <path
        className="device-road__kick"
        d={dashes
          .map((minute) => `M${x(minute)} ${GROUND + 8}h11l-1.500 3h-11z`)
          .join("")}
      />
      <path className="device-road__tick" d={ticks((m) => m % 5 !== 0, 4)} />
      <path
        className="device-road__tick"
        d={ticks((m) => m % 5 === 0 && m % 15 !== 0, 7)}
      />
      <path
        className="device-road__tick device-road__tick--big"
        d={ticks((m) => m % 15 === 0, 11)}
      />
      {minutes
        .filter((minute) => (first + minute) % 15 === 0)
        .map((minute) => (
          <text
            className="device-road__hour"
            key={minute}
            x={x(minute) + 5 / scale}
            y={GROUND + 33 + (letters - 14) * 0.2}
            fontSize={letters}
          >
            {clock(minute)}
          </text>
        ))}
    </svg>
  );
});

const Car = () => (
  <svg viewBox="0 0 108 48" aria-hidden="true">
    <path className="device-road__beam" d="M103 27L190 14V46L103 33Z" />
    <path className="device-road__sticks" d="M14 8L2 3M16 11L0 9" />
    <path
      className="device-road__body"
      d="M6 34V20Q6 16 10 15L20 13L30 4Q32 2 35 2H62Q65 2 67 4L79 15L98 19Q104 20 104 26V34Q104 37 101 37H9Q6 37 6 34Z"
    />
    <path
      className="device-road__window"
      d="M26 14L34 7H47V15H25ZM51 7H61L70 15H51Z"
    />
    <path className="device-road__front" d="M99 23H105V29H99Z" />
    <path className="device-road__rear" d="M5 21H10V27H5Z" />
    {[27, 83].map((at) => (
      <g
        className="device-road__wheel"
        key={at}
        style={{ transformOrigin: `${at}px 37px` }}
      >
        <circle className="device-road__tire" cx={at} cy="37" r="10" />
        <circle className="device-road__hub" cx={at} cy="37" r="4.5" />
        <path
          className="device-road__spoke"
          d={`M${at} 29V45M${at - 8} 37H${at + 8}`}
        />
      </g>
    ))}
  </svg>
);

/** My line on the bench, then both teams on the ice: as shares of the room and of the ice. */
const BENCH = [0.4, 0.57, 0.74, 0.9];
const SKATERS: [share: number, y: number, mine: boolean][] = [
  [0.1, 66, false],
  [0.22, 60, true],
  [0.29, 68, false],
  [0.38, 62, true],
  [0.6, 61, true],
  [0.68, 67, false],
  [0.77, 62, true],
  [0.87, 67, false],
];

/** The colours of the picture, like those of the lesson drawings: they are not the interface’s. */
const SCENE = {
  "--sky": "#0b2440",
  "--white": "#fff",
  "--ridge": "#143a63",
  "--tree": "#174a53",
  "--lamp": "#7c97ad",
  "--lit": "#ffcf7d",
  "--wall": "#1d4a7d",
  "--roof": "#123157",
  "--door": "#dfeaf0",
  "--hall": "#27333b",
  "--room": "#dfe7ea",
  "--shade": "#101619",
  "--wood": "#a8683a",
  "--name": "#173f6d",
  "--glass": "#9dbccb",
  "--blue": "#1f5fb4",
  "--red": "#d92f3f",
  "--mesh": "#9aa9b1",
  "--kick": "#ffc940",
  "--black": "#000",
  "--asphalt": "#1a2024",
  "--sign": "#2d7fe0",
  "--dim": "#6f7d86",
  "--beam": "#fff2c8",
  "--rear": "#e2384a",
  "--tire": "#05080a",
  "--hub": "#c9d6dc",
  "--stick": "#d79a5b",
  "--flake": "#f3f7f8",
};
const DAY = {
  ...SCENE,
  "--sky": "#d3ebf6",
  "--ridge": "#6f9dbe",
};

export type RoadProps = {
  night: Night;
  /** The minute that the flag stands on. */
  at: number;
  /** Where on the page the flag stands, as a share of its width. */
  aim?: number;
  /** What the flag says instead of its time. */
  flag?: string;
  daylight?: boolean;
  /** Nobody travels: the road without its flag. */
  empty?: boolean;
  mine?: { number: string | null; colors?: SweaterColors };
  /** The other team skates too. */
  opposed?: boolean;
  crests?: [CrestTeam, CrestTeam];
  room?: string;
  /** The time at a minute: "8:41 PM", or without its half of the day on the ruler. */
  say: (minute: number, short?: boolean) => string;
  /** Let go at this minute. */
  seek: (minute: number) => void;
  back?: () => void;
  on?: () => void;
};

/** The trip as one road, drawn to scale: home, the drive, the rink, and the way back. */
export function Road({
  night,
  at,
  aim = 0.36,
  flag,
  daylight,
  empty,
  mine,
  opposed,
  crests,
  room,
  say,
  seek,
  back,
  on,
}: RoadProps) {
  const { still: calm } = useMotion();
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const far = useRef<HTMLDivElement>(null);
  const car = useRef<HTMLDivElement>(null);
  const me = useRef<HTMLSpanElement>(null);
  const post = useRef<HTMLSpanElement>(null);
  const word = useRef<HTMLElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const now = useRef({ at, aim, drawn: false });
  const [size, setSize] = useState({ wide: 0, scale: 0 });
  const [held, setHeld] = useState(false);
  const { wide, scale } = size;
  const unit = MINUTE * scale;
  const label = useRef(flag);
  label.current = flag;
  const clock = useMemo(() => (minute: number) => say(minute, true), [say]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const read = () =>
      setSize({
        wide: element.clientWidth,
        scale: element.clientHeight / HEIGHT,
      });
    read();
    const watcher = new ResizeObserver(read);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  const draw = (words?: string) => {
    const { at: minute, aim: share } = now.current;
    if (!world.current || !far.current || !unit) return;
    const stands = carAt(night, minute);
    const lead = Math.max(
      0,
      Math.min(night.length * unit - wide, minute * unit - wide * share),
    );
    world.current.style.translate = `${-lead}px`;
    far.current.style.translate = `${-Math.min(lead * 0.35, Math.max(0, FAR * scale - wide))}px`;
    if (car.current && stands) {
      car.current.style.translate = `${stands.at * unit - 70 * scale}px`;
      car.current.style.setProperty("--spin", `${stands.at * 62}deg`);
      car.current.toggleAttribute("data-drives", stands.drives);
    }
    if (me.current) {
      me.current.style.translate = `${minute * unit}px`;
      me.current.toggleAttribute("data-inside", !!stands?.drives);
    }
    if (post.current && word.current) {
      post.current.style.translate = `${minute * unit}px`;
      post.current.toggleAttribute(
        "data-end",
        minute * unit - lead > wide * 0.66,
      );
      word.current.textContent = words ?? say(minute);
    }
    if (range.current) {
      range.current.value = String(Math.round(minute));
      range.current.setAttribute("aria-valuetext", say(minute));
    }
  };
  const latest = useRef(draw);
  latest.current = draw;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new size draws the road again
  useEffect(() => {
    const from = { ...now.current };
    const by = Math.abs(at - from.at);
    const end = () => {
      now.current = { at, aim, drawn: true };
      latest.current(label.current);
    };
    if (calm || !unit || !from.drawn || (by < 1.5 && aim === from.aim)) {
      end();
      if (!unit) now.current.drawn = false;
      return;
    }
    const lasts = Math.min(1500, 420 + by * 22);
    let began: number | undefined;
    let frame = requestAnimationFrame(function step(time) {
      began ??= time;
      const gone = Math.min(1, (time - began) / lasts);
      const eased = gone < 0.5 ? 2 * gone * gone : 1 - (-2 * gone + 2) ** 2 / 2;
      now.current = {
        at: from.at + (at - from.at) * eased,
        aim: from.aim + (aim - from.aim) * eased,
        drawn: true,
      };
      latest.current(gone < 1 ? undefined : label.current);
      if (gone < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [at, aim, night, calm, unit, wide, flag, say]);

  const drag = useRef<{ x: number; at: number; moved: boolean }>(undefined);
  const go = (minute: number) => {
    const next = Math.max(6, Math.min(night.length - 12, minute));
    // A tick at every quarter of an hour that passes under the flag.
    if (Math.floor(next / 15) !== Math.floor(now.current.at / 15)) feel("tick");
    now.current = { ...now.current, at: next };
    draw();
  };
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button) return;
    drag.current = { x: event.clientX, at: now.current.at, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setHeld(true);
  };
  const letGo = () => {
    if (drag.current?.moved) seek(now.current.at);
    drag.current = undefined;
    setHeld(false);
  };
  const { room: bench, ice } = useMemo(() => sceneryOf(night), [night]);

  return (
    <div
      className="device-road"
      ref={root}
      data-held={held || undefined}
      data-day={daylight || undefined}
      style={
        {
          ...(daylight ? DAY : SCENE),
          "--s": scale,
          "--u": `${unit}px`,
        } as CSSProperties
      }
    >
      <div
        className="device-road__view"
        onPointerDown={press}
        onPointerMove={(event) => {
          const from = drag.current;
          if (!from) return;
          const by = event.clientX - from.x;
          if (!from.moved && Math.abs(by) < 4) return;
          from.moved = true;
          go(from.at - by / unit);
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
      >
        {scale > 0 && (
          <>
            <div className="device-road__far" ref={far}>
              <Far scale={scale} />
            </div>
            <div className="device-road__world" ref={world}>
              <Near night={night} scale={scale} room={room} clock={clock} />
              <div aria-hidden="true">
                {bench &&
                  !empty &&
                  BENCH.map((share) => (
                    <span
                      className="device-road__man"
                      key={share}
                      style={put(bench[0] + (bench[1] - bench[0]) * share, 48)}
                    >
                      <Sweater colors={mine?.colors} />
                    </span>
                  ))}
                {!empty &&
                  SKATERS.filter(([, , ours]) => ours || opposed).map(
                    ([share, y, ours]) => (
                      <span
                        className="device-road__man"
                        key={share}
                        style={put(ice[0] + (ice[1] - ice[0]) * share, y)}
                      >
                        <Sweater colors={ours ? mine?.colors : undefined} />
                      </span>
                    ),
                  )}
                {crests && (
                  <span
                    className="device-road__crests"
                    style={put((ice[0] + ice[1]) / 2, 36)}
                  >
                    {crests.map((team) => (
                      <Crest key={team.name} team={team} size={20} decorative />
                    ))}
                  </span>
                )}
              </div>
              {night.leave !== undefined && (
                <div className="device-road__car" ref={car}>
                  <Car />
                </div>
              )}
              {!empty && (
                <>
                  <span className="device-road__me" ref={me} aria-hidden="true">
                    <Sweater number={mine?.number} colors={mine?.colors} />
                  </span>
                  <span
                    className="device-road__flag"
                    ref={post}
                    aria-hidden="true"
                  >
                    <b ref={word} />
                  </span>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {!empty && (
        <>
          <input
            className="device-road__range"
            ref={range}
            type="range"
            aria-label="The night"
            min={6}
            max={Math.round(night.length - 12)}
            step={1}
            defaultValue={Math.round(at)}
            onChange={(event) => go(event.currentTarget.valueAsNumber)}
            onBlur={() => {
              if (Math.abs(now.current.at - at) >= 1) seek(now.current.at);
            }}
            onKeyUp={() => {
              if (Math.abs(now.current.at - at) >= 1) seek(now.current.at);
            }}
          />
          <span className="device-road__ring" />
          <div className="device-road__go">
            <button
              type="button"
              aria-label="Part before"
              disabled={!back}
              onClick={back}
            >
              <ChevronLeft aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Next part"
              disabled={!on}
              onClick={on}
            >
              <ChevronRight aria-hidden />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
