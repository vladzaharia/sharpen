import {
  type CSSProperties,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Sweater } from "../../../../packages/ui/src";
import type { SweaterColors } from "../../../../packages/ui/src/ice";
import { move } from "../../../../packages/ui/src/motion";
import { RinkLines } from "../../../../packages/ui/src/rink-lines";
import { lightIce } from "../lesson/ice";
import type { PlayClock } from "./answer-clock";
import {
  type Board,
  boardOf,
  headOf,
  lengthOf,
  lineOf,
  playOf,
  type Role,
} from "./answer-ice";
import type { AnswerWords } from "./answer-words";

type Drawn = NonNullable<AnswerWords["play"]>;
const plain = {
  ours: undefined,
  theirs: { primary: "#f3f7f8", secondary: "#5d6a72" },
};
/** On light ice the sweaters are those of the drills. */
const light = {
  acts: { primary: "#16e4c6", secondary: "#064957" },
  ours: { primary: "#164e76", secondary: "#92d9f8" },
  theirs: { primary: "#fff5ef", secondary: "#ae3249" },
};
const lightOf = ({ acts, ours }: Role) =>
  light[!ours ? "theirs" : acts ? "acts" : "ours"];

/** The lines of a rink 200 feet long, or turned to look out of a net. */
function Ice({ board }: { board: Board }) {
  const { feet, more, less, place, play, frame } = board;
  const clip = useId();
  const [x, y] = place([0, 0]);
  const turned = play.scene.turned;
  const [wide, high] = board.ice;
  const line = Math.max(1.5 / feet, 0.55);
  // Beyond the boards as far as the picture goes.
  const out = `M${-x - 9} ${-y - 9}h${frame.width + 18}v${frame.height + 18}h${-frame.width - 18}Z`;
  const r = 28 * feet;
  const [w, h] = [wide * feet, high * feet];
  const [top, foot] = [-more, h + less];
  const boards = `M${r} ${top}H${w - r}A${r} ${r} 0 0 1 ${w} ${top + r}V${foot - r}A${r} ${r} 0 0 1 ${w - r} ${foot}H${r}A${r} ${r} 0 0 1 0 ${foot - r}V${top + r}A${r} ${r} 0 0 1 ${r} ${top}Z`;
  return (
    <g transform={`translate(${x} ${y})`} className="hone-answer__ice">
      <clipPath id={clip}>
        <path d={boards} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <g
          transform={`scale(${feet})${
            turned === -90
              ? " matrix(0 -1 1 0 0 200)"
              : turned === 90
                ? " matrix(0 1 -1 0 85 0)"
                : ""
          }`}
          strokeWidth={line}
        >
          <circle cx={100} cy={42.5} r={15} />
          {[31, 169].flatMap((a) =>
            [20.5, 64.5].map((b) => (
              <g key={`${a} ${b}`}>
                <circle cx={a} cy={b} r={15} />
                {!frame.small && <circle cx={a} cy={b} r={1} />}
              </g>
            )),
          )}
          <g
            transform={
              turned
                ? undefined
                : `translate(0 ${top / feet}) scale(1 ${(foot - top) / h})`
            }
          >
            <RinkLines px={(frame.small ? 0.5 : 1) / feet} edged />
          </g>
          {[11, 189].map((a) => {
            const to = a < 100 ? 1 : -1;
            return (
              <g key={a}>
                <path
                  data-crease=""
                  d={`M${a} 36.5A6 6 0 0 ${to > 0 ? 1 : 0} ${a} 48.5Z`}
                />
                <path
                  data-net=""
                  strokeWidth={4 / feet}
                  d={`M${a} 39.5L${a - to * 3.4} 40.2V44.8L${a} 45.5`}
                />
              </g>
            );
          })}
        </g>
      </g>
      <path data-out="" fillRule="evenodd" d={out + boards} />
    </g>
  );
}

function draw(root: HTMLElement, board: Board, time: number) {
  const { play, frame } = board;
  const { men, puck } = board.at(time);
  const put = (element: Element | null, at?: readonly [number, number]) => {
    if (at && element instanceof HTMLElement)
      element.style.transform = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px)`;
  };
  const set = (name: string, d: string) =>
    root.querySelector(`[data-way="${name}"]`)?.setAttribute("d", d);
  for (const [i, role] of play.roles.entries()) {
    put(root.querySelector(`[data-role="${role.id}"]`), men[i]);
    if (!role.acts && !frame.small)
      set(
        role.id,
        time > 1
          ? lineOf(board.run(role.id, Math.max(0, time - 14), time))
          : "",
      );
  }
  put(root.querySelector(".hone-answer__puck"), puck);
  // The head of a way that ends under the sweater says nothing.
  const head = root.querySelector<SVGPathElement>("[data-head]");
  const end = board.run(play.scene.focus, time, 100).at(-1);
  const man = men[play.roles.findIndex((role) => role.acts)];
  if (head && end && man)
    head.style.visibility =
      Math.hypot(end[0] - man[0], end[1] - man[1]) > board.size * 0.62
        ? ""
        : "hidden";
  set("done", time > 1 ? lineOf(board.run(play.scene.focus, 0, time)) : "");
  if (puck) set("puck", lineOf(board.trail(Math.max(0, time - 24), time)));
}

/** The drawn play. The paint of the block is the ice: no sheet and no frame. */
export function AnswerRink({
  play: { scene, numbers },
  clock,
  at,
  ours,
  theirs = plain.theirs,
  small,
  whole,
}: {
  play: Pick<Drawn, "scene" | "numbers">;
  /** Moves the drawing. */
  clock?: PlayClock;
  /** Or one still moment, in seconds. */
  at?: number;
  ours?: SweaterColors;
  theirs?: SweaterColors;
  small?: boolean;
  /** Light ice over the whole picture, as every drill has it. */
  whole?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<Board["frame"]>();
  const play = useMemo(() => playOf(scene), [scene]);
  const board = useMemo(() => frame && boardOf(play, frame), [play, frame]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      const tan = Number.parseFloat(
        getComputedStyle(element).getPropertyValue("--tan"),
      );
      setFrame({
        width,
        height,
        tan: tan || 0,
        small,
        whole,
        leans: matchMedia("(min-width: 1100px)").matches && width >= 480,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [small, whole]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !board) return;
    const show = () =>
      draw(
        element,
        board,
        ((clock ? clock.state.seconds : (at ?? 0)) / scene.duration) * 100,
      );
    show();
    return clock?.subscribe(show);
  }, [board, clock, at, scene]);

  const way = board?.run(scene.focus, 0, 100) ?? [];
  const thick = Math.max(small ? 3 : 7, (board?.size ?? 0) * 0.17);
  const goes = !!board && lengthOf(way) > board.size * 0.5;
  return (
    <div
      ref={root}
      className="hone-answer__rink"
      data-small={small || undefined}
      data-whole={whole || undefined}
      style={
        {
          "--man": `${board?.size ?? 0}px`,
          ...(whole ? lightIce : undefined),
        } as CSSProperties
      }
      aria-hidden
    >
      {board && (
        <>
          <svg aria-hidden="true">
            <Ice board={board} />
            <g className="hone-answer__way" strokeWidth={thick}>
              {goes && (
                <>
                  <path data-all="" d={lineOf(way)} />
                  <path data-head="" d={headOf(way, thick * 1.7)} />
                  <path data-way="done" />
                </>
              )}
              {!small &&
                play.roles
                  .filter((role) => !role.acts)
                  .map((role) => (
                    <path
                      key={role.id}
                      data-way={role.id}
                      data-tail={role.ours ? "ours" : "theirs"}
                      strokeWidth={thick * 0.42}
                    />
                  ))}
              {scene.tracks.p && (
                <path data-way="puck" strokeWidth={thick * 0.5} />
              )}
            </g>
          </svg>
          {play.roles.map((role) => (
            <span
              key={role.id}
              className="hone-answer__man"
              data-role={role.id}
              data-acts={role.acts || undefined}
              data-ours={role.ours || undefined}
              style={{ "--scale": role.scale } as CSSProperties}
            >
              <Sweater
                colors={whole ? lightOf(role) : role.ours ? ours : theirs}
                number={
                  small && !role.acts
                    ? undefined
                    : (numbers[role.id] ?? role.id.replace("-", ""))
                }
              />
            </span>
          ))}
          {scene.tracks.p && <i className="hone-answer__puck" />}
        </>
      )}
    </div>
  );
}

/** The play is over and it worked: ours lift their arms. */
export function cheer(root: Element | null) {
  for (const man of root?.querySelectorAll<HTMLElement>(
    ".hone-answer__man[data-ours] > .ui-sweater",
  ) ?? [])
    move(
      man,
      { translate: "0 0" },
      { from: { translate: "0 -16%" }, spring: "pop" },
    );
}
