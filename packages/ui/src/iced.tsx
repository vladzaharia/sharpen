import { Clock3 } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { placeWords, useBoardSlot } from "./board.js";
import {
  ICE,
  type RinkPosition,
  rinkPositionName,
  rinkPositions,
  type SweaterColors,
  sweaterKit,
} from "./ice.js";
import { move } from "./motion.js";
import { Plate } from "./plate.js";
import { Cloth, Sweater } from "./sweater.js";
import { sweaterNameAmong } from "./sweater-name.js";

export type IcedPlace = {
  position: RinkPosition;
  /** Null is a place that nobody has. Leave a place out and it is not drawn. */
  name: string | null;
  number?: string | null;
  letter?: "C" | "A";
  state?: "late" | "asked" | "out";
  me?: boolean;
  /** The sweater of a sub from another team. */
  colors?: SweaterColors;
  /** Under the name, such as "10 minutes late". */
  note?: string;
  /** Instead of Open. */
  openLabel?: string;
  /** What the place is called on a board, such as "Line 1, left wing". */
  place?: string;
  /** Makes it a place of the `Board` around it. */
  id?: string;
  blocked?: string;
  onSelect?: () => void;
};

export type IcedProps = {
  /** Painted at the blue line. */
  name?: string;
  line: readonly IcedPlace[];
  colors?: SweaterColors;
  label?: string;
  /** The first thing under a slanted head: it runs up to it and is cut by it. */
  under?: boolean;
  /** Whole ice inside its boards, on a field of paint, in place of a strip
   * from edge to edge. */
  boards?: boolean;
  ref?: Ref<HTMLDivElement>;
};

const colors = {
  "--ice": ICE.sheet,
  "--ice-line": ICE.blue,
  "--ice-open": ICE.open,
  "--ink": ICE.ink,
  "--dim": ICE.ink,
  "--block": ICE.sheet,
  "--focus": ICE.blue,
  "--plate-edge": ICE.ink,
} as CSSProperties;

/** The end of a rink, in feet around the center dot, turned to stand upright. */
function Ends({ boards }: { boards?: boolean }) {
  const line = { fill: "none", stroke: ICE.red, strokeWidth: 0.32 };
  return (
    <svg
      className="ui-iced__rink"
      viewBox={boards ? "-42.5 24.5 85 75.5" : "-37.95 26.07 75.89 70.88"}
      aria-hidden="true"
      focusable="false"
    >
      <g transform="rotate(90)">
        {boards && (
          <rect
            x="-99.7"
            y="-42.2"
            width="199.4"
            height="84.4"
            rx="27.7"
            fill={ICE.sheet}
          />
        )}
        <path d="M89-4H84.5A6 6 0 0 0 84.5 4H89Z" {...line} fill={ICE.crease} />
        <path d={boards ? "M89-36.8V36.8" : "M89-38V38"} {...line} />
        <path
          d="M89-3H91.4Q92.6-3 92.6-1.8V1.8Q92.6 3 91.4 3H89"
          fill="none"
          stroke={ICE.net}
          strokeWidth="0.48"
        />
        {[-22, 22].map((y) => (
          <g key={y} transform={`translate(69 ${y})`}>
            <circle r="15" {...line} />
            <circle r="1" fill={ICE.red} />
            <path
              d="M6 .9H2V3.9M6-.9H2V-3.9M-6 .9H-2V3.9M-6-.9H-2V-3.9M2.9 14.7V16.9M-2.9 14.7V16.9M2.9-14.7V-16.9M-2.9-14.7V-16.9"
              {...line}
            />
          </g>
        ))}
        {boards && (
          <rect
            x="-99.5"
            y="-42"
            width="199"
            height="84"
            rx="27.5"
            fill="none"
            stroke={ICE.boards}
            strokeWidth="1"
          />
        )}
      </g>
    </svg>
  );
}

/** Beside a name where the ice turns into a list. */
const SHORT: Record<RinkPosition, string> = {
  LW: "Left wing",
  C: "Center",
  RW: "Right wing",
  LD: "Left D",
  RD: "Right D",
  G: "Goalie",
};

function Spot({
  place,
  colors: team,
  order,
  old,
  cloth,
  among,
}: {
  place: IcedPlace;
  colors?: SweaterColors;
  order: number;
  old: boolean;
  cloth: string;
  /** Everybody on this ice: two with one surname get their first letter. */
  among: string[];
}) {
  const { position, name, number, letter, state, me, note, onSelect } = place;
  const open = name === null;
  const also = (names: string) => (old ? ` ${names}` : "");
  const words = placeWords({
    place: place.place ?? rinkPositionName(position),
    name,
    number,
    letter,
    state,
    me,
  });
  const shown = open
    ? (place.openLabel ?? "Open")
    : me && !old
      ? "You"
      : sweaterNameAmong(name, among) || "Player";
  const slot = useBoardSlot({
    id: place.id ?? position,
    name,
    place: place.place ?? rinkPositionName(position),
    blocked: place.blocked,
    pressed: undefined,
  });
  const button = !!onSelect || (!!slot && !!place.id);

  // Whoever is new here comes over the boards.
  const face = useRef<HTMLSpanElement>(null);
  const who = open ? "" : `${name} ${number ?? ""}`;
  const before = useRef(who);
  useLayoutEffect(() => {
    if (before.current === who || !face.current) return;
    before.current = who;
    move(
      face.current,
      {},
      { from: { translate: "0 34px" }, spring: "hop", delay: order * 36 },
    );
  }, [who, order]);

  const tail = state === "asked" ? "?" : state === "out" ? " out" : "";
  const content: ReactNode = (
    <>
      <span
        ref={face}
        className={`ui-iced__face${also("rink-plate")}`}
        data-face=""
      >
        {open ? (
          <Plate state="open" position={position} />
        ) : (
          <Sweater
            number={number}
            colors={place.colors ?? team}
            cloth={place.colors ? undefined : cloth}
          />
        )}
      </span>
      <span
        className={`ui-iced__who${also("rink-name")}`}
        title={name ?? undefined}
        style={
          {
            "--letters": shown.length + tail.length,
            "--signs": Number(state === "late") + Number(!!letter),
          } as CSSProperties
        }
      >
        {state === "late" && <Clock3 aria-hidden />}
        <span className="ui-iced__words">
          {shown}
          {tail}
        </span>
        {letter && <i>{letter}</i>}
      </span>
      {note && (
        <span className={`ui-iced__note${also("rink-delay")}`}>{note}</span>
      )}
    </>
  );
  const props = {
    className: `ui-iced__spot${also("rink-slot")}`,
    "data-state": open ? "open" : state,
    "data-me": me || undefined,
    "data-at": SHORT[position],
  };
  return (
    <li
      className="ui-iced__place"
      data-place={position}
      data-open={open || undefined}
    >
      {button ? (
        <button
          type="button"
          {...(place.id ? slot : {})}
          {...props}
          aria-label={[words, note].filter(Boolean).join(", ")}
          onClick={onSelect}
        >
          {content}
        </button>
      ) : (
        <span
          {...props}
          role="img"
          aria-label={[words, note].filter(Boolean).join(", ")}
        >
          {content}
        </span>
      )}
    </li>
  );
}

/** Up to five skaters and the goalie where they stand, in sweaters. With `id`
 * on its places inside a `Board`, they can be moved. */
export function Iced(props: IcedProps) {
  return <Drawn {...props} />;
}

/** The ice of today's pages has the class names their styles and checks use. */
export function Drawn({
  name,
  line,
  colors: team,
  label,
  under,
  boards,
  ref,
  old = false,
}: IcedProps & { old?: boolean }) {
  const cloth = `${useId()}cloth`;
  if (!line.length) return null;
  const among = line.flatMap(({ name }) => name ?? []);
  return (
    <div
      ref={ref}
      className={old ? "ui-iced tactical-rink" : "ui-iced"}
      data-under={under || undefined}
      data-boards={boards || undefined}
      data-notes={line.some((place) => place.note) || undefined}
      style={colors}
    >
      <div className="ui-iced__cut">
        <div className="ui-iced__field">
          <Ends boards={boards} />
          <svg className="ui-iced__cloth" aria-hidden="true">
            <symbol id={cloth} viewBox="0 0 200 200">
              <Cloth kit={sweaterKit(team)} />
            </symbol>
          </svg>
          {name && (
            <span
              className="ui-iced__name"
              aria-hidden="true"
              style={{ "--fit": Math.min(1, 8 / name.length) } as CSSProperties}
            >
              {name}
            </span>
          )}
          <ul
            className={old ? "ui-iced__line rink-line" : "ui-iced__line"}
            aria-label={label ?? name}
          >
            {rinkPositions.map((position, order) => {
              const place = line.find((item) => item.position === position);
              return place ? (
                <Spot
                  key={position}
                  place={place}
                  colors={team}
                  order={order}
                  old={old}
                  cloth={cloth}
                  among={among}
                />
              ) : null;
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
