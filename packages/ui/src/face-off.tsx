import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { ICE } from "./ice.js";
import { move, prefersReducedMotion } from "./motion.js";
import { contrast, isColor, readable } from "./palette.js";

export type FaceOffTeam = {
  name: string;
  /** The two colors of the team, as six-digit hex. */
  team: string;
  second?: string;
  /** Its logo, plain and without words of its own. */
  crest?: ReactNode;
};
export type FaceOffProps = {
  /** On the left. */
  home: FaceOffTeam;
  away: FaceOffTeam;
  /** What stands on the seam: the clock before the game, the score after it. */
  children: ReactNode;
  /** The game was not there before: the halves close and the teams meet. */
  fresh?: boolean;
};

const WHITE = "#ffffff";
/** White is written on both halves, so a team in a light color wears its other
 * one here, and a team that has none wears a deeper shade. */
export function faceColor({ team, second }: FaceOffTeam): string {
  const own = [team, second].filter(isColor);
  return (
    own.find((color) => contrast(color, WHITE) >= 4.5) ??
    readable(own[0] ?? ICE.ink, WHITE, "#000000", 4.5)
  );
}

/** Two teams on one picture, cut by the slope, with the game on the seam. */
export function FaceOff({ home, away, children, fresh }: FaceOffProps) {
  const node = useRef<HTMLDivElement>(null);
  const met = useRef(false);
  useLayoutEffect(() => {
    const picture = node.current;
    if (!picture || !fresh || met.current || prefersReducedMotion(window))
      return;
    met.current = true;
    const [left, right, seam, , host, guest, foot] = picture.children;
    const drop = foot?.querySelector(".ui-face-off__drop");
    if (!left || !right || !seam || !host || !guest || !drop) return;
    const runs = [
      move(left, {}, { from: { translate: "-100% -8%" }, ms: 460 }),
      move(right, {}, { from: { translate: "100% 8%" }, ms: 460 }),
      move(seam, {}, { from: { translate: "0 -100%" }, ms: 260, delay: 380 }),
      move(
        host,
        {},
        { from: { translate: "-120% 0" }, spring: "pop", delay: 160 },
      ),
      move(
        guest,
        {},
        { from: { translate: "120% 0" }, spring: "pop", delay: 160 },
      ),
      move(drop, {}, { from: { opacity: 0 }, ms: 200, delay: 560 }),
    ];
    return () => {
      for (const run of runs) run.stop();
    };
  }, [fresh]);
  return (
    <div
      ref={node}
      className="ui-face-off"
      style={
        {
          "--home": faceColor(home),
          "--away": faceColor(away),
          "--seam": ICE.red,
        } as CSSProperties
      }
    >
      <i className="ui-face-off__half" />
      <i className="ui-face-off__half" />
      <i className="ui-face-off__seam" />
      <i className="ui-face-off__dot" />
      <div className="ui-face-off__crest">{home.crest}</div>
      <div className="ui-face-off__crest">{away.crest}</div>
      <div className="ui-face-off__foot">
        <b>{home.name}</b>
        <div className="ui-face-off__drop">{children}</div>
        <b>{away.name}</b>
      </div>
    </div>
  );
}
