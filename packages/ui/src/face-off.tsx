import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { faceColor, ICE } from "./ice.js";
import { move, prefersReducedMotion } from "./motion.js";

export type FaceOffTeam = {
  name: string;
  /** The two colors of the team, as six-digit hex. */
  team: string;
  second?: string;
  /** Its logo, plain and without words of its own. */
  crest?: ReactNode;
  /** Makes the name a way somewhere, such as a link around it. */
  open?: (name: string) => ReactNode;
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

/** Such a name is set smaller, or it would reach its crest. */
const long = ({ name }: FaceOffTeam) => name.length > 30 || undefined;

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
      data-paint="black"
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
        <b data-long={long(home)}>{home.open?.(home.name) ?? home.name}</b>
        <div className="ui-face-off__drop">{children}</div>
        <b data-long={long(away)}>{away.open?.(away.name) ?? away.name}</b>
      </div>
    </div>
  );
}
