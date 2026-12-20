import { ArrowDown, Play } from "lucide-react";
import type { RefObject } from "react";
import { Button } from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { clock } from "../../../team/format";

type Goal = Scrimmage["goals"][number];
type Event = Omit<Goal, "forTeam"> & { title: string; detail: string };
type GoalTarget = RefObject<HTMLHeadingElement | null>;
type Playback = { watch: (at: number, shift?: number) => void; busy: boolean };

function Timeline({
  watch,
  busy,
  title,
  events,
  estimated,
  duration,
  target,
}: Playback & {
  title: "Goals" | "Shifts";
  events: Event[];
  estimated?: number;
  duration?: number;
  target?: GoalTarget;
}) {
  if (!events.length) return null;
  return (
    <section className="hsc-stack">
      <div className="hsc-line">
        <h2 ref={target} tabIndex={target ? -1 : undefined}>
          {title}
        </h2>
        {!!estimated && (
          <span className="hsc-meta">
            {estimated === 1
              ? "1 estimated start or end"
              : `${estimated} estimated starts or ends`}
          </span>
        )}
      </div>
      <ol className="hsc-events" aria-label={title}>
        {events.map(
          ({ at, watchAt, title: name, detail, onIce, unmatched }, i) => {
            const jerseys = onIce?.map((number) => `#${number}`) ?? [];
            if (unmatched && unmatched > 0)
              jerseys.push(`${unmatched} unidentified`);
            const event = `${title === "Goals" ? "goal" : "shift"} ${i + 1}`;
            return (
              <li key={event}>
                <div className="hsc-event">
                  <strong>{name}</strong>
                  <p className="hsc-meta">
                    {filmClock(at)}
                    {detail && ` · ${detail}`}
                  </p>
                </div>
                <Button
                  aria-label={`Watch ${event}`}
                  disabled={busy}
                  onClick={() =>
                    watch(watchAt ?? at, title === "Shifts" ? i : undefined)
                  }
                >
                  Watch
                </Button>
                {duration !== undefined &&
                  duration > 0 &&
                  at >= 0 &&
                  at <= duration && (
                    <span className="hsc-goal-track" aria-hidden>
                      <span
                        style={{
                          insetInlineStart: `${(at / duration) * 100}%`,
                        }}
                      />
                    </span>
                  )}
                {jerseys.length > 0 && (
                  <p className="hsc-meta hsc-on-ice">
                    On ice · {jerseys.join(", ")}
                  </p>
                )}
              </li>
            );
          },
        )}
      </ol>
    </section>
  );
}

export function Shifts({
  skater,
  ...playback
}: Playback & { skater: ScrimmageSkater }) {
  return (
    <Timeline
      {...playback}
      title="Shifts"
      estimated={skater.estimatedEdges}
      events={skater.shiftStarts.map((at, i) => {
        const length = skater.shiftSeconds[i];
        return {
          at,
          title: `Shift ${i + 1}`,
          detail: length === undefined ? "" : `${filmClock(length)} long`,
        };
      })}
    />
  );
}

export { scoring } from "./score";

export function Goals({
  goals,
  target,
  ...playback
}: Playback & { goals: Event[]; target: GoalTarget; duration?: number }) {
  return (
    <Timeline {...playback} title="Goals" events={goals} target={target} />
  );
}

export function SessionSummary({
  session,
  score,
  target,
  watch,
  busy,
}: Playback & {
  session: Scrimmage;
  score: string;
  target: GoalTarget;
}) {
  return (
    <section className="hsc-summary">
      <div className="hsc-stack">
        <h2>Against {session.opponent}</h2>
        <p className="hsc-meta">
          {session.rink} · {clock(session.startsAt)}–{clock(session.endsAt)} PT
        </p>
      </div>
      <GameFigures
        items={[
          { label: "Video score", value: score },
          {
            label: "Length",
            value: filmClock(session.endsAt - session.startsAt),
          },
          {
            label: "Skater time in their zone",
            full: "Share of team skater time in the offensive zone",
            value: `${session.offensive}%`,
          },
        ]}
      />
      <div className="hsc-actions">
        <Button
          aria-label="Watch replay"
          variant="primary"
          disabled={busy}
          onClick={() => watch(0)}
        >
          <Play size={17} aria-hidden />
          Watch replay
        </Button>
        {session.goals.length > 0 && (
          <Button
            aria-label="Jump to goals"
            className="hsc-jump"
            onClick={() => {
              target.current?.scrollIntoView({ block: "start" });
              target.current?.focus({ preventScroll: true });
            }}
          >
            Goals <ArrowDown size={17} aria-hidden />
          </Button>
        )}
      </div>
    </section>
  );
}
