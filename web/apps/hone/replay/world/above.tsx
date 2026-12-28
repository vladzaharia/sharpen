// The view "From above": every player as a numbered sweater on the rink. A
// moment that passes changes only the places that moved; the sweaters and the
// rink are drawn again only when they look different.
import { Focus, Map as MapIcon } from "lucide-react";
import {
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ICE } from "../../../../../packages/ui/src/ice.js";
import { RinkLines } from "../../../../../packages/ui/src/rink-lines";
import type { Shape } from "../../../../../src/team/coaching/clip-drawing";
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { Overhead } from "../eye";
import type { Camera as Lens } from "../lens";
import { NameOf } from "../names";
import {
  BACK,
  called,
  type Distance,
  type Pause,
  plateWidth,
  seat,
  tape,
  trimmed,
} from "../pause";
import { Plates } from "../pause-film";
import type { Laid, Piece, Shown } from "../trails";
import { filmView, ofRink, onIce, project } from "./camera";
import { Circle, crease } from "./markings";
import { fingers, step } from "./move";
import { PuckMark, puckAt, stillness } from "./puck";
import { netOf, reached } from "./reached";
import {
  apart,
  type Box,
  cloth,
  ease,
  inkOn,
  inkOnKit,
  lean,
  measurements,
  nextSeen,
  note,
  type Part,
  paleOnIce,
  playPart,
  type Scene,
  type Skater,
  said,
  scene,
  shownLanes,
  followed as skating,
  type Tag,
  toNet,
  who,
  widen,
} from "./seen";
import type { Look, Moved, ViewProps } from "./view";
import { keep, type Line, place, whole as seen } from "./visible";

const shirt =
  "M-6-19Q0-15 6-19L16-15Q18-14 19-11L25 5 17 9 14 2 15 18H-15L-14 2-17 9-25 5-19-11Q-18-14-16-15Z";
const trim = "M-6-18Q0-11 6-18M-22 1l6 3M22 1l-6 3M-13.6 13H13.6";
/** Width of the shirt in the units it is drawn in. */
export const units = 50;

/** What there is to draw of a rink. */
export type Ice = Pick<
  SentHead["rink"],
  "length" | "width" | "goals" | "blue" | "dots"
>;

/** The game's own rink, up the drawing instead of up the record: its boards,
 * lines, dots and nets where the record has them. */
export const Rink = memo(function Rink({ rink }: { rink: Ice }) {
  const { length, width, goals, blue } = rink;
  const middle = length / 2;
  return (
    <g aria-hidden>
      <rect
        width={length}
        height={width}
        rx="28"
        fill={ICE.sheet}
        stroke="#e0a800"
        strokeWidth="1.25"
        vectorEffect="non-scaling-stroke"
      />
      <g fill="none" stroke={ICE.red} strokeWidth=".35">
        {goals.map(([x, y], end) => (
          <g
            key={x}
            transform={`translate(${x} ${width - y}) scale(${end ? -1 : 1} 1) translate(-11 -42.5)`}
          >
            <path fill={ICE.crease} d={crease} />
            {/* The net behind the goal line: netting, then its red frame. */}
            <g data-net>
              <path
                fill="#ffffff"
                stroke="none"
                d="M11 39.5H9.2Q7.3 40 7.3 42.5T9.2 45.5H11Z"
              />
              <path
                stroke="#8d9aa3"
                strokeWidth=".18"
                d="M7.5 41H11M7.3 42.5H11M7.5 44H11M8.5 39.8V45.2M9.8 39.5V45.5"
              />
              <path
                strokeWidth=".5"
                d="M11 39.5H9.2Q7.3 40 7.3 42.5T9.2 45.5H11"
              />
              <path strokeWidth=".7" d="M11 39.5V45.5" />
            </g>
          </g>
        ))}
        {rink.dots.map(([x, up]) => {
          const y = width - up;
          const key = `${x} ${y}`;
          if (x <= blue[0] || x >= blue[1])
            return <Circle key={key} x={x} y={y} dot={ICE.red} />;
          if (Math.abs(x - middle) >= 1)
            return <circle key={key} cx={x} cy={y} r="1" fill={ICE.red} />;
          return (
            <g key={key} stroke={ICE.blue}>
              <circle cx={x} cy={y} r="15" />
              <circle cx={x} cy={y} r="1" fill={ICE.blue} stroke="none" />
            </g>
          );
        })}
      </g>
      <RinkLines
        px={0.22}
        sheet={{ length, width, goals: [goals[0][0], goals[1][0]], blue }}
      />
    </g>
  );
});

/** A flat piece of a line, up the drawing instead of up the record. */
export const outlined = ({ outline }: Pick<Piece, "outline">, width: number) =>
  `M${outline.map(([x, y]) => `${x.toFixed(2)} ${(width - y).toFixed(2)}`).join("L")}Z`;

/** One sweater, around the middle of where he is. */
export const Shirt = memo(function Shirt({
  color,
  kit,
  number,
  kind,
  hollow,
  faded,
  stripes,
}: Pick<Look, "color" | "kit" | "number" | "kind"> & {
  hollow: boolean;
  /** His place was worked out, not seen: the cloth fades, never the number. */
  faded: boolean;
  stripes: string;
}) {
  const official = kind === "official";
  const fill = official ? "#f3f7f8" : (kit ?? cloth(color));
  // Pale cloth would leave no outline on the ice.
  const pale = kit ? paleOnIce(kit) : color === 1;
  const team = official || pale ? "#4a5560" : fill;
  const ink = official ? "#0b1013" : kit ? inkOnKit(kit) : inkOn(fill);
  return (
    <g strokeLinejoin="round">
      <g opacity={faded ? 0.7 : 1}>
        {kind === "goalie" && !hollow && (
          <g fill={fill} stroke="#0b1013" strokeWidth="2.4">
            <rect x="-16" y="10" width="13" height="15" rx="4" />
            <rect x="3" y="10" width="13" height="15" rx="4" />
          </g>
        )}
        <path
          d={shirt}
          fill={hollow ? "#ffffff" : fill}
          stroke={hollow ? team : "#0b1013"}
          strokeWidth={hollow ? 3.4 : 2.4}
          {...(hollow && { strokeDasharray: "6 4", "data-hollow": true })}
        />
        {official && !hollow && (
          <>
            <path d={shirt} fill={`url(#${stripes})`} />
            <path d="M-22-1l8 4M22-1l-8 4" stroke="#e8792b" strokeWidth="4" />
          </>
        )}
        {!hollow && !official && (
          <path
            d={trim}
            fill="none"
            stroke={ink}
            strokeWidth="2"
            opacity=".55"
          />
        )}
      </g>
      {number !== null && !official && (
        <text
          y="10"
          className="hone-world__number"
          fill={hollow ? "#0b1013" : ink}
        >
          {number}
        </text>
      )}
    </g>
  );
});

const Player = memo(function Player({
  x,
  y,
  k,
  color,
  kit,
  number,
  kind,
  known,
  chosen,
  moved,
  heading,
  stripes,
  side,
  id,
}: Look & {
  id: number;
  x: number;
  y: number;
  k: number;
  known: Skater["known"];
  chosen: boolean;
  moved: boolean;
  heading?: number;
  stripes: string;
}) {
  const hollow = known === "hollow";
  return (
    <g
      transform={`translate(${x} ${y}) scale(${k})`}
      data-s={id}
      data-side={side ?? undefined}
      data-known={known}
    >
      {chosen && (
        <g fill="none" data-chosen>
          <circle r="31" stroke="#0b1013" strokeWidth="8" />
          <circle r="31" className="hone-world__teal" strokeWidth="4" />
        </g>
      )}
      {moved && (
        <g fill="none" data-moved strokeLinejoin="round">
          <path d={shirt} stroke="#0b1013" strokeWidth="13" />
          <path d={shirt} className="hone-world__teal" strokeWidth="9" />
        </g>
      )}
      {heading !== undefined && (
        <path
          d="M28-8 41 0 28 8Z"
          transform={`rotate(${heading})`}
          fill={
            !hollow || (kit && paleOnIce(kit))
              ? "#121a1f"
              : (kit ?? cloth(color))
          }
          opacity={hollow ? 0.5 : 0.92}
          data-wedge
        />
      )}
      <g>
        <Shirt
          color={color}
          kit={kit}
          number={number}
          kind={kind}
          hollow={hollow}
          faded={known === "worked"}
          stripes={stripes}
        />
      </g>
    </g>
  );
});

/** Where a line ends: at the teammate, or short of who closes it. */
function stop(
  { from, end, open }: Scene["lanes"][number],
  sweater: number,
): XY {
  if (open) return end;
  const long = Math.hypot(end[0] - from[0], end[1] - from[1]) || 1;
  const to = Math.max(Math.min(long, sweater * 0.7), long - sweater * 0.65);
  return [
    from[0] + ((end[0] - from[0]) * to) / long,
    from[1] + ((end[1] - from[1]) * to) / long,
  ];
}

const tagSize = (tag: Tag) => ({
  w: 14 + tag.text.length * 8.5 + tag.unit.length * 7 + (tag.net ? 18 : 0),
  h: 22,
});

function Tags({
  tags,
  at,
  sweater,
  stage,
  taken,
  lanes,
}: {
  tags: Tag[];
  at: Map<number, XY>;
  sweater: number;
  stage: { w: number; h: number };
  taken: Box[];
  lanes: Line[];
}) {
  const used = [...taken];
  return tags.map((tag) => {
    const from = at.get(tag.id);
    if (!from || from[0] < 0 || from[0] > stage.w) return null;
    const box = place(from, tagSize(tag), sweater, stage, used, lanes);
    if (!box) return null;
    used.push(box);
    return (
      <g
        key={`${tag.id}-${tag.net ? "net" : tag.unit}`}
        transform={`translate(${box.x} ${box.y})`}
        className="hone-world__tag"
        data-mine={tag.mine}
        data-tag={tag.net ? "net" : tag.unit}
      >
        <rect width={box.w} height={box.h} rx={tag.unit === "mph" ? 11 : 3} />
        {tag.net && <title>{toNet}</title>}
        {tag.net && <path d="M5 6h12v10H5zM9 6v10M13 6v10M5 11h12" />}
        <text x={box.w / 2 + (tag.net ? 9 : 0)} y="16">
          {tag.text}
          <tspan dx="3">{tag.unit}</tspan>
        </text>
      </g>
    );
  });
}

export type AboveProps = ViewProps & {
  slot?: HTMLElement | null;
  /** The reader's own side: speed tags are kept to it. */
  ours?: "a" | "b" | null;
  /** The reader's own path: his speed is in teal. */
  mine?: number;
  /** "Outline: not seen" or "Only film until 0:37", for the switch row.
   * `gap`: nobody is on the record right now. */
  say?(line: string | undefined, gap: boolean): void;
  /** A tap on empty ice. */
  toggle?(): void;
  /** The stage before it is measured. */
  size?: { w: number; h: number };
  /** Where the film's picture looks, if it looks anywhere. */
  lens?(): Lens | null | undefined;
  /** The lines on the ice: mine, and the puck's. */
  trails?: { laid: Laid; shown: Shown };
  /** Whom a press measures from, and everybody's last seconds. */
  pause?: Pause;
  /** What is drawn on the ice: all of it is in the picture at first. */
  hold?: Shape[];
  /** Told how the ice lies in the box, each time it is drawn. */
  seen?(view: Overhead, box: HTMLElement | null): void;
};

/** The shape of the film's picture. */
/** Who is not drawn for being cut by an edge: never the chosen, a moved one
 * or one a line goes to. */
export function leftOut(
  { skaters, lanes, receiver }: Pick<Scene, "skaters" | "lanes" | "receiver">,
  cut: (one: Skater) => boolean,
) {
  const linked = new Set(lanes.map((lane) => lane.to));
  if (receiver) linked.add(receiver.id);
  return new Set(
    skaters
      .filter(
        (one) => !one.chosen && !one.moved && !linked.has(one.id) && cut(one),
      )
      .map((one) => one.id),
  );
}

const FILM = 16 / 9;
const span = (at: number[]) => [Math.min(...at), Math.max(...at)] as const;
/** Seconds of film the nearer view must hold before it comes back. */
const CALM = 3;

export function Above(props: AboveProps) {
  const { record, head, now, playing, chosen, moved } = props;
  const stripes = useId();
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(props.size ?? { w: 800, h: 356 });
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  // How much the page's slants cover at the top and bottom, and at the right.
  const probe = useRef<HTMLDivElement>(null);
  const [safe, setSafe] = useState({ y: 0, x: 0 });
  const { look, figures, ours, mine, found: snapshot } = props;
  const found = useMemo(
    () =>
      snapshot ??
      scene({
        record,
        head,
        now,
        playing,
        chosen,
        look,
        figures,
        moved,
        ours,
        mine,
      }),
    [
      record,
      head,
      now,
      playing,
      chosen,
      look,
      figures,
      moved,
      ours,
      mine,
      snapshot,
    ],
  );

  const { length, width } = head.rink;
  const { w, h } = size;
  // After a move the moved player and both ends of every line are to be seen.
  const measured = !playing && moved.length > 0;
  const fit = Math.min(w / (length + 4), h / (width + 4));
  // The whole rink, far enough out that a sweater on the boards is whole.
  const roomy = Math.min(fit, (w - 44) / length, (h - 44 - 2 * safe.y) / width);
  // Close enough to fill the height; never so close that under 45 ft of ice
  // stand high or 60 ft wide.
  const least = Math.max(fit, h / (width + 4));
  const most = Math.max(least, Math.min(h / 45, w / 60));
  // After a move it goes out further to hold the player and the net, but the
  // dark above and below the ice stays at most a sixth of the picture.
  const floor = Math.max(fit, (h * 5) / (6 * width));
  // Only the whole rink goes further out than that.
  const closeness = (part: Part & { out?: boolean }) =>
    Math.min(
      most,
      Math.max(
        part.out ? roomy : measured ? floor : least,
        Math.min(w / part.w, h / part.h),
      ),
    );
  const narrowest =
    typeof window !== "undefined" && window.innerWidth >= 700 ? 34 : 32;
  const sizeAt = (ppf: number) => Math.max(narrowest, 3.9 * ppf);
  /** Where the view's middle lands for a wish: never far past the boards. */
  const centre = (
    want: number,
    ppf: number,
    view: number,
    long: number,
    /** Pixels of the picture the page covers along this way. */
    covered = 0,
  ) => {
    // How far past the boards the view may go: a sweater's half.
    const edge = Math.max(2, 22 / ppf);
    if (covered) {
      // Somebody at the boards is brought out from under the page's slant.
      const room =
        Math.max(0, (long + 2 * edge - view / ppf) / 2) + covered / ppf;
      return Math.min(long / 2 + room, Math.max(long / 2 - room, want));
    }
    return view / ppf >= long + 2 * edge
      ? long / 2
      : Math.min(
          long + edge - view / ppf / 2,
          Math.max(view / ppf / 2 - edge, want),
        );
  };
  /** A sweater on the screen, the view's middle being at `x`, `y`. */
  const worn = (x: number, y: number, ppf: number, at: XY) => {
    const s = sizeAt(ppf);
    const [px, py] = [w / 2 + (at[0] - x) * ppf, h / 2 + (at[1] - y) * ppf];
    return { x: px - s / 2, y: py - s * 0.42, w: s, h: s * 0.92 };
  };
  /** All of it can be seen, the button in the corner not over it. */
  const clearly = (box: Box) =>
    !(box.x < 110 && box.y < safe.y + 44) && seen(box, size, safe);
  /** Cut by an edge of what is seen: neither wholly in nor wholly out. */
  const cut = (x: number, y: number, ppf: number, at: XY) => {
    const box = worn(x, y, ppf, at);
    const [l, r, t, b] = [box.x, box.x + box.w, box.y, box.y + box.h];
    // The top and bottom edges rise to the right.
    const top = safe.y * (1 - Math.max(0, l) / w);
    const bottom = h - (safe.y * Math.min(w, r)) / w;
    if (r <= 0 || l >= w - safe.x || b <= top || t >= bottom) return false;
    return !clearly(box);
  };
  /** Moves a wished view a little, so that nobody near an edge is cut. */
  const nudge = (part: Part, skaters: Skater[]): Part => {
    const ppf = closeness(part);
    const cx = centre(part.x, ppf, w, length);
    const cy = centre(part.y, ppf, h, width);
    const many = (x: number, y: number) =>
      skaters.filter((one) => cut(x, y, ppf, [one.x, one.y])).length;
    let best = { x: cx, y: cy, n: many(cx, cy), far: 0 };
    if (!best.n) return part;
    for (let dx = -10; dx <= 10; dx += 2)
      for (let dy = -6; dy <= 6; dy += 2) {
        const x = centre(cx + dx, ppf, w, length);
        const y = centre(cy + dy, ppf, h, width);
        const n = many(x, y);
        const far = Math.hypot(x - cx, y - cy);
        if (n < best.n || (n === best.n && far < best.far))
          best = { x, y, n, far };
      }
    return { ...part, x: best.x, y: best.y };
  };

  // The view goes calmly with the play while it plays, goes there at once when
  // the film is moved or a player has been, and holds still otherwise, so
  // nothing walks away under a finger.
  const followed = useRef<
    Part & {
      now: number;
      moved: Moved[];
      /** What it was worked out for. */
      key: string;
      /** The whole rink: the nearer view cannot hold who it must. */
      out: boolean;
      /** Since when it could again. */
      since?: number;
    }
  >(undefined);
  const holding = useRef(false);
  const [, setLetGo] = useState(0);
  const had = followed.current;
  // The whole rink rests only where it fits with dark of at most a sixth
  // above and below; on a taller stage it would be a thin strip.
  const thin = width * roomy < (h * 5) / 6;
  // Who has to be in the picture: whoever a line goes to, and whoever the film
  // shows of those playing. Without the film's own camera, everybody playing.
  const { trails } = props;
  const lens = props.lens?.();
  const film = lens ? filmView(head, lens, FILM) : null;
  const sent = new Set(found.lanes.map((lane) => lane.to));
  if (found.receiver) sent.add(found.receiver.id);
  const must = new Set([
    ...sent,
    ...skating(found.skaters)
      .filter((one) => {
        if (!film) return true;
        const at = project(
          film,
          FILM,
          ofRink([one.x, width - one.y], head.rink, 3),
        );
        return !!at && at.every((n) => n >= 0 && n <= 1);
      })
      .map((one) => one.id),
  ]);
  // The puck is never left out of the picture, whether or not it is sure.
  const loose = puckAt(props.record, now)?.at;
  const disc: XY | undefined = loose && [loose[0], width - loose[1]];
  const key = `${w} ${h} ${safe.x} ${safe.y} ${thin} ${[...must]}`;
  if (
    !had ||
    (!holding.current &&
      (playing ||
        had.now !== now ||
        (!props.comparing && (had.moved !== moved || had.key !== key))))
  ) {
    const play = playPart(found.skaters);
    const last = measured
      ? found.skaters.find((one) => one.id === moved.at(-1)?.id)
      : undefined;
    // The net his distance is to.
    const net =
      last &&
      netOf(
        head.rink.goals.map(([x, y]): XY => [x, width - y]),
        [last.x, last.y],
      );
    const held = [...reached(found), ...(net ? [net] : [])];
    const near = [...(measured ? held : []), ...(disc ? [disc] : [])];
    const want = play && near.length ? widen(play, near) : play;
    if (want) {
      const by = closeness(want);
      const fits = want.w <= w / by + 0.1 && want.h <= h / by + 0.1;
      let towards: Part = want;
      if (!fits && last && net) {
        // Too much to hold: the moved player and his net stay in, and the
        // view leans from them toward everybody else.
        const s = sizeAt(by);
        const side = s / 2 / by;
        towards = {
          ...want,
          x: lean(want.x, [last.x, net[0]], w / by, side, side + safe.x / by),
          y: lean(
            want.y,
            [last.y, net[1]],
            h / by,
            side + safe.y / by,
            side + safe.y / by,
          ),
        };
      }
      // The view leans far enough to take in all who must be there.
      const asked = found.skaters.filter((one) => must.has(one.id));
      if (fits && asked.length) {
        const s = sizeAt(by);
        const side = s / 2 / by;
        towards = {
          ...towards,
          x: lean(
            towards.x,
            span(asked.map((one) => one.x)),
            w / by,
            side,
            side + safe.x / by,
          ),
          y: lean(
            towards.y,
            span(asked.map((one) => one.y)),
            h / by,
            side + safe.y / by,
            side + safe.y / by,
          ),
        };
      }
      let aim = nudge(towards, found.skaters);
      if (measured && fits) {
        // Whoever the move brought in is kept clear of the page's edges.
        const ppf = closeness(aim);
        const s = sizeAt(ppf);
        const cx = centre(aim.x, ppf, w, length, safe.x);
        const cy = centre(aim.y, ppf, h, width, safe.y);
        const { k, dx, dy } = keep(
          held.map(([x, y]) => ({
            x: w / 2 + (x - cx) * ppf - s / 2,
            y: h / 2 + (y - cy) * ppf - s * 0.42,
            w: s,
            h: s * 0.92,
          })),
          size,
          safe,
        );
        aim = {
          x: cx - dx / ppf,
          y: cy - dy / ppf,
          w: aim.w / k,
          h: aim.h / k,
        };
      }
      if (disc && !thin && measured) {
        const reach = closeness(aim);
        /** As near the wish as leaves the puck clear of the page's edges. */
        const towardsPuck = (
          want: number,
          at: number,
          long: number,
          before: number,
          after: number,
        ) => {
          const half = long / 2 / reach;
          return Math.min(
            at + Math.max(0, half - (24 + before) / reach),
            Math.max(at - Math.max(0, half - (24 + after) / reach), want),
          );
        };
        aim = {
          ...aim,
          x: towardsPuck(aim.x, disc[0], w, 0, safe.x),
          y: towardsPuck(aim.y, disc[1], h, safe.y, safe.y),
        };
      }
      // The chosen player, or the one just moved, never leaves the view.
      const him = last ?? found.skaters.find((one) => one.chosen);
      const hold = (at: number, his: number, half: number) =>
        Math.min(his + half, Math.max(his - half, at));
      const kept = (part: Part): Part => {
        if (!him) return part;
        const reach = closeness(part);
        return {
          ...part,
          x: hold(part.x, him.x, Math.max(0, w / reach / 2 - 6)),
          y: hold(part.y, him.y, Math.max(0, h / reach / 2 - 6)),
        };
      };
      // The nearer view cannot always hold everybody: there the lines alone
      // may ask for the whole rink.
      const needed = thin ? asked.filter((one) => sent.has(one.id)) : asked;
      /** Whether this view holds all who must be there, and every line from
       * one end to the other. */
      const holds = (part: Part, set?: Map<number, XY>) => {
        const ppf = closeness(part);
        const under = measured ? safe : { x: 0, y: 0 };
        const x = centre(part.x, ppf, w, length, under.x);
        const y = centre(part.y, ppf, h, width, under.y);
        const spots = set ?? apart(found.skaters, sizeAt(ppf) / ppf);
        return (
          needed.every((one) =>
            clearly(worn(x, y, ppf, spots.get(one.id) ?? [one.x, one.y])),
          ) &&
          found.lanes.every((lane) =>
            [lane.from, lane.end].every(([ex, ey]) =>
              seen(
                {
                  x: w / 2 + (ex - x) * ppf - 2,
                  y: h / 2 + (ey - y) * ppf - 2,
                  w: 4,
                  h: 4,
                },
                size,
                safe,
              ),
            ),
          )
        );
      };
      /** Whether the puck is in what is seen of this view. */
      const shows = (part: Part) => {
        if (!disc) return true;
        const ppf = closeness(part);
        const under = measured ? safe : { x: 0, y: 0 };
        const x = centre(part.x, ppf, w, length, under.x);
        const y = centre(part.y, ppf, h, width, under.y);
        const [px, py] = [
          w / 2 + (disc[0] - x) * ppf,
          h / 2 + (disc[1] - y) * ppf,
        ];
        return clearly({ x: px - 8, y: py - 8, w: 16, h: 16 });
      };
      /** The same view, gone to where as many as fit are in it: the lines
       * first, then the film's skaters, then everybody playing, then as near
       * as can be to `from`. */
      const fitted = (part: Part, [fx, fy]: XY): Part => {
        const ppf = closeness(part);
        const under = measured ? safe : { x: 0, y: 0 };
        const spots = apart(found.skaters, sizeAt(ppf) / ppf);
        const bx = centre(fx, ppf, w, length, under.x);
        const by = centre(fy, ppf, h, width, under.y);
        const playing = found.skaters.filter((o) => o.look.kind !== "official");
        let best = part;
        let most: number[] = [];
        // The boards stop the view: many wishes land on one and the same spot.
        const tried = new Set<string>();
        for (let dx = -100; dx <= 100; dx += 2)
          for (let dy = -40; dy <= 40; dy += 2) {
            const next = kept({ ...part, x: bx + dx, y: by + dy });
            const x = centre(next.x, ppf, w, length, under.x);
            const y = centre(next.y, ppf, h, width, under.y);
            if (tried.has(`${x} ${y}`)) continue;
            tried.add(`${x} ${y}`);
            const inside = (all: Skater[]) =>
              all.filter((one) =>
                clearly(worn(x, y, ppf, spots.get(one.id) ?? [one.x, one.y])),
              ).length;
            const lines = Number(!found.lanes.length || holds(next, spots));
            // Worse on the lines: nothing else can make up for it.
            if (lines < (most[0] ?? 0)) continue;
            const score = [
              lines,
              Number(shows(next)),
              inside(asked),
              inside(playing),
              -Math.hypot(x - bx, y - by),
            ];
            const first = score.findIndex((n, i) => n !== most[i]);
            if (
              first >= 0 &&
              (score[first] ?? 0) > (most[first] ?? -Infinity)
            ) {
              best = next;
              most = score;
            }
          }
        return best;
      };
      if (thin) {
        // At rest it looks where the film does.
        const on = film && !measured ? onIce(film, head.rink) : undefined;
        aim = fitted(aim, on ? [on[0], width - on[1]] : [aim.x, aim.y]);
      }
      // On a wide, low stage the nearer view would gain a hand's breadth and
      // cut the boards off.
      const lost =
        (!thin && !measured) || !holds(kept(aim)) || !shows(kept(aim));
      const step = had ? Math.abs(now - had.now) : 0;
      const going = !!had && playing && step < 2;
      // Playing, the view does not come back the moment it can.
      const since = going && had.out && !lost ? (had.since ?? now) : undefined;
      const out = lost || (since !== undefined && now - since < CALM);
      if (out)
        aim = { x: length / 2, y: width / 2, w: w / roomy, h: h / roomy };
      const calmly = going ? ease(had, { ...aim }, step) : aim;
      // A pass that would leave the picture is followed faster.
      const eased =
        going && !shows(calmly) ? ease(had, { ...aim }, step * 4) : calmly;
      // On its way back in, it is still allowed to be that far out.
      const next = {
        ...eased,
        out: out || (going && had.out && w / eased.w < least),
      };
      followed.current = {
        ...(next.out ? next : { ...next, ...kept(next) }),
        now,
        moved,
        key,
        ...(since !== undefined && { since }),
      };
    }
  }
  const part = followed.current ?? {
    x: length / 2,
    y: width / 2,
    w: 0,
    h: 0,
    out: false,
  };
  const whole = camera.zoom < 1;
  const ppf = whole
    ? roomy
    : Math.min(
        most * 4,
        Math.max(part.out ? roomy : fit, closeness(part) * camera.zoom),
      );
  const sweater = sizeAt(ppf);
  const under = measured && !whole && !part.out ? safe : { x: 0, y: 0 };
  const cx = centre(part.x + camera.x, ppf, w, length, under.x);
  const cy = centre(part.y + camera.y, ppf, h, width, under.y);
  const [ox, oy] = [w / 2 - cx * ppf, h / 2 - cy * ppf];
  const screen = (x: number, y: number): XY => [ox + x * ppf, oy + y * ppf];

  const { seen: tell } = props;
  useLayoutEffect(() => {
    tell?.(
      {
        cx,
        cy: width - cy,
        scale: ppf,
        width: w,
        height: h,
        rink: head.rink,
      },
      root.current,
    );
  }, [tell, cx, cy, ppf, w, h, width, head]);

  // Something drawn that the nearer view would cut asks for the whole rink,
  // and lets go of it again.
  const held = !!props.hold?.length;
  const widened = useRef(false);
  const fits = () =>
    (props.hold ?? []).every((shape) => {
      const r = shape.kind === "circle" ? shape.r : 0;
      const ends =
        shape.kind === "circle" ? [shape.at] : [shape.from, shape.to];
      return ends.every(([x, y]) => {
        const [px, py] = screen(x, width - y);
        const edge = r * ppf + 8;
        return (
          px >= edge &&
          px <= w - edge - safe.x &&
          py >= edge + safe.y &&
          py <= h - edge - safe.y
        );
      });
    });
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again in a box of another size
  useLayoutEffect(() => {
    if (held && !fits()) {
      widened.current = true;
      setCamera({ zoom: 0.5, x: 0, y: 0 });
    } else if (!held && widened.current) {
      widened.current = false;
      setCamera({ zoom: 1, x: 0, y: 0 });
    }
  }, [held, w, h]);

  // The film's camera is read after it has drawn: looked for once more.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new moment is looked at again, though nothing here reads it.
  useEffect(() => {
    const later = setTimeout(() => setLetGo((was) => was + 1), 400);
    return () => clearTimeout(later);
  }, [now, playing]);

  // Where the sweaters are drawn and taken: apart, so every number reads.
  const shown = apart(found.skaters, sweater / ppf);
  const spot = (one: Skater): XY => shown.get(one.id) ?? [one.x, one.y];

  // Nobody is shown half: one still cut by an edge is left out. Never the
  // chosen or a moved one.
  const linked = sent;
  const left = whole
    ? new Set<number>()
    : leftOut(found, (one) => cut(cx, cy, ppf, spot(one)));

  // Everything the handlers need, as it is now.
  const live = useRef({ props, found, ppf, screen, sweater, cx, cy, spot });
  live.current = { props, found, ppf, screen, sweater, cx, cy, spot };

  /** Lets the view go to what is now to be seen. */
  const reframe = () =>
    setCamera((was) => (was.zoom < 1 ? was : { zoom: 1, x: 0, y: 0 }));
  /** A finger has left the ice: after a drag the view widens. */
  const letGo = () => {
    if (!holding.current) return;
    holding.current = false;
    if (!live.current.props.comparing) reframe();
    setLetGo((was) => was + 1);
  };
  const put = ({ rink }: SentHead, id: number, x: number, y: number) =>
    live.current.props.move({
      id,
      at: [
        Math.min(rink.length, Math.max(0, x)),
        rink.width - Math.min(rink.width, Math.max(0, y)),
      ],
    });
  const pick = (id: number) => {
    const { review, pause, chosen, choose } = live.current.props;
    if (review) return;
    if (pause?.all.some((one) => one.id === id)) pause.press(id);
    else choose(id === chosen ? undefined : id);
  };
  /** Slides the ice under the view, from where it stands, so a slide past the
   * boards is not kept. */
  const slide = (dx: number, dy: number) => {
    const { ppf, cx, cy } = live.current;
    setCamera((was) => ({
      ...was,
      x: cx - (followed.current?.x ?? cx) - dx / ppf,
      y: cy - (followed.current?.y ?? cy) - dy / ppf,
    }));
  };
  const taken = useRef<{ id: number; x: number; y: number }>(undefined);
  const [hand] = useState(() =>
    fingers({
      drag(id, dx, dy) {
        const { found, ppf, props, spot } = live.current;
        const him = found.skaters.find((one) => one.id === id);
        if (!him || props.playing || props.readOnly) return;
        holding.current = true;
        if (taken.current?.id !== id) {
          // Taken where he is drawn, so he does not jump under the finger.
          const [x, y] = spot(him);
          taken.current = { id, x, y };
        }
        put(
          props.head,
          id,
          taken.current.x + dx / ppf,
          taken.current.y + dy / ppf,
        );
      },
      pan: slide,
      zoom(factor) {
        setCamera((was) => ({
          ...was,
          zoom: Math.min(4, Math.max(0.5, was.zoom * factor)),
        }));
      },
      tap(x, y, id) {
        const { found, screen, sweater, props, spot } = live.current;
        if (props.readOnly) return;
        if (id !== undefined) return pick(id);
        const near = found.skaters
          .map((one) => {
            const [px, py] = screen(...spot(one));
            return { id: one.id, far: Math.hypot(px - x, py - y) };
          })
          .sort((a, b) => a.far - b.far)[0];
        if (near && near.far <= Math.max(22, sweater / 2)) pick(near.id);
        else if (props.pause?.one) props.pause.away();
        else props.toggle?.();
      },
    }),
  );
  const local = (event: { clientX: number; clientY: number }) => {
    const rect = root.current?.getBoundingClientRect();
    return [
      event.clientX - (rect?.left ?? 0),
      event.clientY - (rect?.top ?? 0),
    ] as const;
  };

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (!box?.width || !box.height) return;
      setSize({ w: box.width, h: box.height });
      const mark = probe.current;
      if (mark)
        setSafe({
          y: mark.offsetTop,
          x: element.clientWidth - mark.offsetLeft,
        });
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    // A pinch on a trackpad comes as a wheel with Control held.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY / 200);
      setCamera((was) => ({
        ...was,
        zoom: Math.min(4, Math.max(0.5, was.zoom * factor)),
      }));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  const gap = found.skaters.length === 0;
  // Looked for again when the film has passed it, or has gone back.
  const until = useRef<{ from: number; at: number }>(undefined);
  const known = until.current;
  if (!gap || (known && (now < known.from || now >= known.at)))
    until.current = undefined;
  if (gap && !until.current) {
    const at = nextSeen(record, now);
    if (at !== undefined) until.current = { from: now, at };
  }
  const line = note(found, until.current?.at);
  const { say } = props;
  const told = useRef<string>("");
  useEffect(() => {
    const next = `${gap}${line}`;
    if (next === told.current) return;
    told.current = next;
    say?.(line, gap);
  }, [say, line, gap]);

  const k = sweater / ppf / units;
  const there = found.skaters.filter((one) => !left.has(one.id));
  const at = new Map(there.map((one) => [one.id, screen(...spot(one))]));
  const players = [...at.values()].map(([x, y]) => ({
    x: x - sweater / 2,
    y: y - sweater * 0.42,
    w: sweater,
    h: sweater * 0.92,
  }));
  const nets = head.rink.goals.map(([gx, gy]) => {
    const [x, y] = screen(gx, width - gy);
    return { x: x - 4.5 * ppf, y: y - 4 * ppf, w: 9 * ppf, h: 8 * ppf };
  });
  // The button is offered once somebody has zoomed, slid or moved; until then
  // it is there for the keyboard alone. None where it would do nothing.
  const offers = !(part.out && camera.zoom === 1);
  const touched =
    camera.zoom !== 1 || !!camera.x || !!camera.y || moved.length > 0;
  // The slants, the button and the count.
  const covered = [
    { x: 0, y: 0, w, h: safe.y },
    { x: 0, y: h - safe.y, w, h: safe.y },
    { x: w - safe.x, y: 0, w: safe.x, h },
    ...(offers && touched && !props.slot
      ? [{ x: 0, y: safe.y, w: 124, h: 44 }]
      : []),
    ...(found.hidden ? [{ x: w - 110, y: safe.y, w: 110, h: 44 }] : []),
    ...(props.pause && props.slot ? [{ x: 0, y: safe.y, w: 156, h: 48 }] : []),
  ];
  const boxes: Box[] = [];
  // My line ends at a ring a little wider than the sweater.
  const ring = (sweater * 0.62) / ppf;
  const me = trails?.shown.me ? trails.laid.me(now, true) : undefined;
  const { pause } = props;
  // Everybody's way, and mine among them: the longer line of mine gives way.
  const back = !!pause?.back.on;
  const fine = () => 1 / ppf;
  /** Where somebody is drawn, which is where a line to them ends. */
  const drawnAt = (id: number | undefined, at: XY): XY => {
    const one = there.find((o) => o.id === id);
    if (!one) return at;
    const [x, y] = spot(one);
    return [x, width - y];
  };
  const feet =
    pause?.lines.map((line) => ({
      ...line,
      from: drawnAt(pause.one?.id, line.from),
      end: drawnAt(line.id, line.end),
    })) ?? [];
  const lines: Piece[] = [
    ...(trails?.laid.lay({
      at: now,
      shown: { ...trails.shown, ...(back && { me: false }) },
      still: stillness(),
      fine,
      above: ring,
    }) ?? []),
    ...(back ? (pause?.ways(fine, ring) ?? []) : []),
    ...feet.flatMap((line) => tape(line, fine, ring)),
  ];
  // One line for one player: the chosen one's own gives way to mine.
  const older =
    back || pause?.one || props.passingOpen || (trails && !trails.shown.me)
      ? []
      : me &&
          there.some(
            (one) =>
              one.chosen &&
              Math.hypot(one.x - me[0], one.y - width + me[1]) < 2,
          )
        ? []
        : found.trail;
  const puck = puckAt(record, now, stillness());
  const flip = ([x, y]: XY) => screen(x, width - y);
  const drawn = puck && {
    at: flip(puck.at),
    solid: puck.solid,
    // Where it came from is the line on the ice.
    tail: [],
  };
  const dot = Math.min(9, Math.max(6.5, ppf * 0.8));
  if (drawn)
    boxes.push({
      x: drawn.at[0] - dot - 3,
      y: drawn.at[1] - dot - 3,
      w: 2 * dot + 6,
      h: 2 * dot + 6,
    });
  // Tags keep off the outlines and the lines too.
  for (const ghost of found.ghosts) {
    const [x, y] = screen(ghost.x, ghost.y);
    boxes.push({
      x: x - sweater / 2,
      y: y - sweater * 0.4,
      w: sweater,
      h: sweater * 0.8,
    });
  }
  const laneLines: Line[] = [];
  // The feet of a pressed skater, and not the passes of one.
  const routes = pause?.one ? [] : shownLanes(found);
  for (const lane of routes) {
    const [x, y] = screen(...lane.from);
    const to = screen(...stop(lane, sweater / ppf));
    laneLines.push([
      { x, y },
      { x: to[0], y: to[1] },
    ]);
  }
  // Who is lower on the ice lies on top; the chosen over all. Drawn and taken
  // in this order.
  const order = [...there].sort((a, b) => +a.chosen - +b.chosen || a.y - b.y);
  const lastMoved = found.skaters.find((one) => one.id === moved.at(-1)?.id);

  const nameOf = useContext(NameOf);
  const tapes = feet.map((line): Line => {
    const [a, b] = trimmed(
      line.from,
      line.end,
      ring,
      line.to === "net" ? 0 : ring,
    ) ?? [line.from, line.end];
    const [from, to] = [flip(a), flip(b)];
    return [
      { x: from[0], y: from[1] },
      { x: to[0], y: to[1] },
    ];
  });
  const seats = seat(
    tapes.map((line, i) => ({ line, w: plateWidth(feet[i] as Distance) })),
    { w, h },
    safe,
    [...players, ...covered.slice(3), ...boxes],
  );
  laneLines.push(...tapes);
  boxes.push(...seats.filter((one): one is Box => !!one));

  const title = whole ? "Follow play" : "Whole rink";
  const control = offers && (
    <button
      type="button"
      className={props.slot ? "hone-space__home" : "hone-world__all"}
      data-quiet={(!props.slot && !touched) || undefined}
      title={title}
      aria-label={title}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={() => setCamera({ zoom: whole ? 1 : 0.5, x: 0, y: 0 })}
    >
      {whole ? <Focus aria-hidden /> : <MapIcon aria-hidden />}
      {props.slot ? <span>{title}</span> : title}
    </button>
  );
  return (
    <section
      ref={root}
      aria-label="The rink from above"
      className="hone-world"
      // Where the focus goes when there is no player to hand it to.
      tabIndex={-1}
      data-paused={!playing}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        const button = (event.target as Element).closest?.("button[data-id]");
        const id = button?.getAttribute("data-id");
        taken.current = undefined;
        event.currentTarget.setPointerCapture(event.pointerId);
        hand.down(
          event.pointerId,
          ...local(event),
          id ? Number(id) : undefined,
        );
      }}
      onPointerMove={(event) => hand.move(event.pointerId, ...local(event))}
      onPointerUp={(event) => {
        hand.up(event.pointerId);
        letGo();
      }}
      onPointerCancel={(event) => {
        hand.cancel(event.pointerId);
        letGo();
      }}
    >
      {/* Said by the buttons and the status below, not by the drawing. */}
      <svg aria-hidden="true">
        <defs>
          <pattern
            id={stripes}
            width="8"
            height="8"
            x="2"
            patternUnits="userSpaceOnUse"
          >
            <rect width="4" height="8" fill="#0b1013" />
          </pattern>
        </defs>
        <g transform={`translate(${ox} ${oy}) scale(${ppf})`}>
          <Rink rink={head.rink} />
          {lines.map((shape, i) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: the pieces are laid out anew each moment
              key={i}
              className="hone-world__line"
              data-line={shape.paint}
              opacity={shape.alpha}
              style={shape.fill ? { fill: shape.fill } : undefined}
              d={outlined(shape, width)}
            />
          ))}
          {me && !pause && (
            <g className="hone-world__me">
              {[0, 1].map((over) => (
                <circle key={over} cx={me[0]} cy={width - me[1]} r={ring} />
              ))}
            </g>
          )}
          {older.map((piece, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a player standing still gives two stretches the same points
            <g key={i} className="hone-world__trail">
              <polyline data-age={piece.age} points={piece.points.join(" ")} />
            </g>
          ))}
          {routes.map((lane) => {
            const [from, end] = [lane.from, stop(lane, sweater / ppf)];
            const d = `M${from}L${end}`;
            const long = Math.hypot(end[0] - from[0], end[1] - from[1]) || 1;
            // The bar across a closed line: 8 px to each side.
            const bar: XY = [
              ((from[1] - end[1]) / long) * (8 / ppf),
              ((end[0] - from[0]) / long) * (8 / ppf),
            ];
            return (
              <g
                key={lane.to}
                className="hone-world__lane"
                data-open={lane.open}
                data-inspected={lane.inspected || undefined}
              >
                <path d={d} />
                <path
                  d={
                    lane.open
                      ? d
                      : `M${end[0] - bar[0]} ${end[1] - bar[1]}L${end[0] + bar[0]} ${end[1] + bar[1]}`
                  }
                />
              </g>
            );
          })}
          {found.ghosts.map((ghost) => (
            <g
              key={ghost.id}
              transform={`translate(${ghost.x} ${ghost.y}) scale(${k})`}
              className="hone-world__ghost"
              data-ghost={ghost.id}
              fill="none"
            >
              <path d={shirt} />
              <path d={shirt} />
            </g>
          ))}
          {order.map((one) => {
            const [x, y] = spot(one);
            // Far from where he is: a short line back to the place.
            if (Math.hypot(x - one.x, y - one.y) <= sweater / ppf / 2)
              return null;
            return (
              <g key={one.id} className="hone-world__lead" data-lead={one.id}>
                <path d={`M${one.x} ${one.y}L${x} ${y}`} />
                <circle cx={one.x} cy={one.y} r={3 / ppf} />
              </g>
            );
          })}
          {pause?.all.map((one) => {
            // Everybody who can be pressed stands in a ring; mine is teal.
            const [x, y] = drawnAt(one.id, one.at);
            return at.has(one.id) ? (
              <g
                key={one.id}
                className="hone-world__can"
                data-mine={one.who === "me" || undefined}
                data-on={one === pause.one || undefined}
              >
                {[0, 1].map((over) => (
                  <circle key={over} cx={x} cy={width - y} r={ring} />
                ))}
              </g>
            ) : null;
          })}
          {order.map((one) => (
            <Player
              key={one.id}
              id={one.id}
              x={spot(one)[0]}
              y={spot(one)[1]}
              k={k}
              side={one.look.side}
              color={one.look.color}
              kit={one.look.kit}
              number={one.look.number}
              sure={one.look.sure}
              kind={one.look.kind}
              kindSure={one.look.kindSure}
              known={one.known}
              chosen={
                one.chosen ||
                one.id === found.receiver?.id ||
                one.id === found.passer?.id
              }
              moved={one.moved}
              heading={one.moved ? undefined : one.heading}
              stripes={stripes}
            />
          ))}
        </g>
        <Tags
          tags={measurements(found, w - safe.x, props.passingOpen).filter(
            // The feet of a pressed skater stand on their own lines.
            (tag) => !pause?.one || tag.unit !== "ft",
          )}
          at={at}
          sweater={sweater}
          stage={{ w: w - safe.x, h }}
          taken={[...players, ...nets, ...covered, ...boxes]}
          lanes={laneLines}
        />
        {drawn && <PuckMark puck={drawn} r={dot} />}
      </svg>
      {!!found.hidden && (
        <div className="hone-world__hidden">{found.hidden} hidden</div>
      )}
      {!playing &&
        !props.readOnly &&
        // Listed by player so the tab order holds; stacked as drawn.
        there.map((one) => {
          const [x, y] = screen(...spot(one));
          const gone = x < -22 || x > w + 22 || y < -22 || y > h + 22;
          if (gone && !linked.has(one.id)) return null;
          const can = pause?.all.find((o) => o.id === one.id);
          const speed = found.tags.find(
            (tag) => tag.id === one.id && tag.unit === "mph",
          );
          return (
            <button
              key={one.id}
              type="button"
              data-id={one.id}
              className="hone-world__grab"
              style={{
                transform: `translate(${x - 22}px, ${y - 22}px)`,
                zIndex: order.indexOf(one) + 1,
              }}
              aria-label={`${can ? called(can, nameOf(can)) : who(one, ours)}${one.known === "hollow" ? ", not seen" : ""}${speed ? `, ${speed.text} mph` : ""}. Move`}
              aria-pressed={can ? can === pause?.one : one.chosen}
              // A press of the keyboard; fingers are read above.
              onClick={(event) => event.detail === 0 && pick(one.id)}
              onKeyDown={(event) => {
                const by = step(event.key, event.shiftKey);
                if (!by) return;
                event.preventDefault();
                const [fx, fy] = spot(one);
                put(head, one.id, fx + by[0], fy + by[1]);
              }}
            />
          );
        })}
      <Plates plates={feet.map((line, i) => ({ ...line, box: seats[i] }))} />
      {pause && props.slot && (
        <button
          type="button"
          className="hone-world__all hone-world__back"
          aria-pressed={back}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={pause.back.turn}
        >
          Last {BACK} seconds
        </button>
      )}
      <div ref={probe} className="hone-world__safe" />
      <p className="hone-world__said" role="status">
        {said(found, ours, lastMoved)}
      </p>
      {props.slot ? createPortal(control, props.slot) : control}
    </section>
  );
}
