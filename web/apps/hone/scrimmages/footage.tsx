import { ArrowDown, ArrowUpRight } from "lucide-react";
import type { RefObject } from "react";
import { ActionLink, Button } from "../../../../packages/ui/src";
import {
  type Scrimmage,
  type ScrimmageSkater,
  scrimmageVideo,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { clock } from "../../../team/format";

type Goal = Scrimmage["goals"][number];
type Event = Omit<Goal, "forTeam"> & { title: string; detail: string };
type GoalTarget = RefObject<HTMLHeadingElement | null>;

function cameras(session: Scrimmage, at = 0, event?: string) {
  return (["follow", "rink"] as const).map((feed) => {
    const href = scrimmageVideo(session.video[feed], at);
    if (!href) return null;
    const label = feed === "follow" ? "Follow" : "Rink";
    return (
      <ActionLink
        key={feed}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={event ? `${label} at ${event}` : `${label} from faceoff`}
        variant={event ? "inline" : "secondary"}
      >
        {label}
        {!event && <ArrowUpRight size={17} aria-hidden />}
      </ActionLink>
    );
  });
}

function Timeline({
  session,
  title,
  events,
  estimated,
  target,
}: {
  session: Scrimmage;
  title: "Goals" | "Shifts";
  events: Event[];
  estimated?: number;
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
                <div>
                  <strong>{name}</strong>
                  <p className="hsc-meta">
                    {filmClock(at)}
                    {detail && ` · ${detail}`}
                  </p>
                </div>
                <div className="hsc-links">
                  {cameras(session, watchAt ?? at, event)}
                </div>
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
  session,
  skater,
}: {
  session: Scrimmage;
  skater: ScrimmageSkater;
}) {
  return (
    <Timeline
      session={session}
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

export function scoring(session: Scrimmage) {
  let us = 0,
    them = 0;
  const goals = [...session.goals]
    .sort((a, b) => a.at - b.at)
    .map(({ forTeam, ...goal }) => {
      if (forTeam) us++;
      else them++;
      return {
        ...goal,
        title: `${us}–${them}`,
        detail: forTeam ? "For" : "Against",
      };
    });
  return { goals, score: `${us}–${them}` };
}

export function Goals({
  session,
  goals,
  target,
}: {
  session: Scrimmage;
  goals: Event[];
  target: GoalTarget;
}) {
  return (
    <Timeline session={session} title="Goals" events={goals} target={target} />
  );
}

export function SessionSummary({
  session,
  score,
  target,
}: {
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
      <div className="hsc-links">
        {cameras(session)}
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
