import { Play } from "lucide-react";
import { Button } from "../../../packages/ui/src";
import { printKey } from "../../../src/team/coaching/replay-print";
import {
  type SkatingExample,
  skatingCues,
} from "../../../src/team/coaching/skating-review";
import { dayLabel } from "../../team/format";
import type { Visit } from "./data";
import { Ice } from "./lesson/ice";
import { Skater } from "./lesson/jersey";
import { replayClock } from "./replay/clock";

export function skatingVisit({
  session,
  route,
}: {
  session: SkatingExample["session"];
  route: Pick<SkatingExample["route"], "at" | "number" | "color" | "shift">;
}): Visit {
  const game = session.date;
  const { at, number, color, shift } = route;
  return {
    page: "scrimmages",
    game,
    detail: String(number),
    at,
    playerView: true,
    bookmark: {
      game,
      at,
      shift: shift - 1,
      chart: {
        mode: "line",
        selection: printKey(number, color),
        marks: true,
        trail: true,
        followRoute: true,
      },
    },
  };
}

function SkateLine({ route }: SkatingExample) {
  const line = route.line?.map(
    ([x, y]) => [(1000 + x) / 10, (425 - y) / 10] as const,
  );
  const first = line?.[0],
    last = line?.at(-1);
  if (!first || !last || line.length < 2) return null;
  const points = line.map((p) => p.join(",")).join(" ");
  return (
    <svg
      viewBox="-6 -6 212 97"
      className="hone-skate-line"
      role="img"
      aria-label={`#${route.number} · ${skatingCues[route.move].label} · ${replayClock(route.at)} to ${replayClock(route.end)}`}
    >
      <Ice width={200} />
      <g fill="none" strokeLinejoin="round" strokeLinecap="round">
        <polyline points={points} stroke="white" strokeWidth={4} />
        <polyline points={points} stroke="#006c7a" strokeWidth={2.5} />
      </g>
      <circle
        cx={first[0]}
        cy={first[1]}
        r={2.6}
        stroke="#006c7a"
        strokeWidth={1.6}
        fill="white"
      />
      <g transform={`translate(${last[0]} ${last[1]}) scale(.36)`}>
        <Skater id="A" team="focus" number={String(route.number)} />
      </g>
    </svg>
  );
}

export function SkateFilm({
  example,
  visit,
  busy,
  dated,
}: {
  example: SkatingExample;
  visit?: (target: Visit) => void;
  busy?: boolean;
  dated?: boolean;
}) {
  const { session, route } = example;
  return (
    <div className="hone-skate-film">
      <SkateLine {...example} />
      <div className="hone-skate-caption">
        <span>
          {dated
            ? skatingCues[route.move].label
            : dayLabel(session.startsAt, Date.now() / 1000)}{" "}
          · Shift {route.shift}
        </span>
        {visit && (
          <Button disabled={busy} onClick={() => visit(skatingVisit(example))}>
            <Play size={16} aria-hidden /> Watch {replayClock(route.at)}
          </Button>
        )}
      </div>
    </div>
  );
}
