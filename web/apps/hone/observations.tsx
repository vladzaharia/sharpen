import { Play } from "lucide-react";
import { Button, Panel, SelectField } from "../../../packages/ui/src";
import type {
  Scene,
  ShiftObservation,
} from "../../../src/team/coaching/observations";
import {
  spacingCues,
  spacingLesson,
  type spacingReview,
  teamObservations,
  teamPattern,
} from "../../../src/team/coaching/position-review";
import { keyOf } from "../../../src/team/coaching/report-key";
import type { Scrimmage } from "../../../src/team/coaching/scrimmage-types";
import { summaries } from "../../../src/training/summary";
import { dayLabel, plural } from "../../team/format";
import type { Visit } from "./data";
import { Ice } from "./lesson/ice";
import { Sweater } from "./lesson/jersey";
import styles from "./observations.css?url";
import { replayClock } from "./replay/clock";
import type { Surface } from "./review/model";
import { skatingVisit } from "./skating";

type Moment = {
  id: string;
  kind: Scene;
  read: string;
  at: number;
  date: number;
  shift?: number;
  route?: ShiftObservation;
  visit: Visit;
};

export function positionMoments(
  report: ReturnType<typeof spacingReview>,
): Moment[] {
  return (
    report?.patterns.flatMap(({ matches, summary }) =>
      matches.map(({ session, route }) => ({
        id: keyOf([session.date, session.startsAt, route]),
        kind: route.kind,
        read: summary,
        at: route.at,
        date: session.startsAt,
        shift: route.shift,
        route,
        visit: skatingVisit({ session, route }),
      })),
    ) ?? []
  );
}

export function teamMoments(session: Scrimmage, number?: number): Moment[] {
  return teamObservations(session, number).map(({ note, shift }) => ({
    id: keyOf([session.date, session.startsAt, note]),
    ...note,
    date: session.startsAt,
    shift,
    visit: { page: "scrimmages", game: session.date, at: note.at },
  }));
}

// Fit both measured paths and keep the closest rink markings in view.
// A leader connects a displaced sweater to its exact endpoint in traffic.
function SpacingMap({ route }: { route: ShiftObservation }) {
  const path = (points: ShiftObservation["line"]) =>
    points.map(([x, y]) => [(x + 1000) / 10, (425 - y) / 10] as const);
  const line = path(route.line),
    peer = path(route.peer);
  const a = line.at(-1),
    b = peer.at(-1);
  if (!a || !b) return null;
  const opponent =
    route.kind === "wall" || route.kind === "race" || route.kind === "slot";
  const points = [...line, ...peer];
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  const dx = Math.max(...xs) - x,
    dy = Math.max(...ys) - y;
  const scale = Math.max(0.45, dx / 152, dy / 76);
  const left = Math.max(
    -32 * scale,
    Math.min(200 - 188 * scale, x + dx / 2 - 110 * scale),
  );
  const top = Math.max(
    -12 * scale,
    Math.min(85 - 91 * scale, y + dy / 2 - 51.5 * scale),
  );
  const together = Math.hypot(a[0] - b[0], a[1] - b[1]) < 21 * scale;
  const label = opponent ? "opponent" : "teammate";
  return (
    <svg
      className="hone-skate-line"
      viewBox={[left, top, 220 * scale, 103 * scale].join(" ")}
      role="img"
      aria-label={`#${route.number} and ${label} · ${spacingCues[route.kind].title} · ${replayClock(route.at)} to ${replayClock(route.end)}`}
    >
      <Ice width={200 * scale} />
      {[peer, line].map((track, i) => {
        const end = track.at(-1);
        if (!end) return null;
        const trail = track.map((p) => p.join(",")).join(" ");
        const offset = !together ? 0 : Boolean(i) === a[0] >= b[0] ? 17 : -17;
        const ink = i ? "#006c7a" : opponent ? "#8b2842" : "#164e76";
        return (
          <g
            key={i ? "viewer" : "other"}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
          >
            <polyline points={trail} stroke="white" strokeWidth={4 * scale} />
            <polyline
              points={trail}
              stroke={ink}
              strokeWidth={2.3 * scale}
              strokeDasharray={i ? undefined : String(3 * scale)}
            />
            <g transform={`translate(${end[0]} ${end[1]}) scale(${scale})`}>
              {together && (
                <>
                  <line x2={offset} stroke={ink} strokeWidth={1} />
                  <circle
                    r={1.7}
                    stroke={ink}
                    strokeWidth={0.8}
                    fill={i ? "#16e4c6" : "white"}
                  />
                </>
              )}
              <g transform={`translate(${offset} 0) scale(.36)`}>
                <Sweater
                  team={i ? "focus" : opponent ? "opponent" : "teammate"}
                  label={i ? String(route.number) : undefined}
                />
              </g>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

type Actions = Pick<Surface, "visit" | "busy"> & {
  practice?: Surface["practice"];
};

export function Observation({
  moments,
  current,
  choose,
  actions,
  title,
  dated,
  showMap,
}: {
  moments: Moment[];
  current?: string;
  choose?: (id: string) => void;
  actions: Actions;
  title: string;
  dated?: boolean;
  showMap?: boolean;
}) {
  const item = moments.find((m) => m.id === current) ?? moments[0];
  if (!item) return null;
  const cue = spacingCues[item.kind];
  const { busy, visit, practice } = actions;
  const setup = spacingLesson(item.kind)?.ice;
  const drill = setup && summaries[setup.i];
  const context = (m: Moment) =>
    [
      !dated && dayLabel(m.date, Date.now() / 1000),
      m.shift && `Shift ${m.shift}`,
    ]
      .filter(Boolean)
      .join(" · ");
  const count = moments.length > 1;
  return (
    <section className="hone-observed" aria-label={title}>
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-observations" />
      )}
      <div className="ho-heading">
        <h2>{title}</h2>
        {count && <span>{plural(moments.length, "example")}</span>}
      </div>
      <Panel className="ho-reading">
        {choose && count ? (
          <SelectField
            hideLabel
            label={`Choose an example · ${title}`}
            disabled={busy}
            value={item.id}
            onValueChange={choose}
            renderValue={() => <span>{cue.title}</span>}
            options={moments.map((m) => ({
              value: m.id,
              label: [context(m), replayClock(m.at), spacingCues[m.kind].title]
                .filter(Boolean)
                .join(" · "),
            }))}
          />
        ) : (
          <h3>{cue.title}</h3>
        )}
        <div className="ho-facts" aria-live="polite" aria-atomic="true">
          {context(item) && <span>{context(item)}</span>}
          <p>{item.read}</p>
          {showMap && item.route && <SpacingMap route={item.route} />}
          <p>
            <strong>Next shift · </strong>
            {cue.cue}
          </p>
        </div>
        <div className="ho-actions">
          {visit && (
            <Button
              disabled={busy}
              variant={showMap ? "primary" : "secondary"}
              onClick={() => visit(item.visit)}
              aria-label={`Watch ${replayClock(item.at)} · ${cue.title}`}
            >
              <Play aria-hidden size={16} />
              Watch {replayClock(item.at)}
            </Button>
          )}
          {practice && drill && setup && (
            <Button
              disabled={busy}
              onClick={() => practice(setup.i, setup.detail)}
            >
              {drill.title}
            </Button>
          )}
        </div>
      </Panel>
    </section>
  );
}

export function PlayerSpacing({
  report,
  surface,
  dated,
}: {
  report: ReturnType<typeof spacingReview>;
  surface: Surface;
  dated?: boolean;
}) {
  const picker = surface.observations;
  return (
    <Observation
      moments={positionMoments(report)}
      current={picker?.choice?.spacing}
      choose={picker && ((spacing) => picker.choose({ spacing }))}
      title={surface.staff ? "Skater positioning" : "Your positioning"}
      actions={surface}
      dated={dated}
    />
  );
}

export function TeamObservations({
  session,
  surface,
  number,
}: {
  session: Scrimmage;
  surface: Surface;
  number?: number;
}) {
  const picker = surface.observations;
  return (
    <Observation
      moments={teamMoments(session, number)}
      current={picker?.choice?.teamNote}
      choose={picker && ((teamNote) => picker.choose({ teamNote }))}
      title="Team observations"
      actions={surface}
      dated
    />
  );
}

export function CompareObservations({
  sessions,
  actions,
}: {
  sessions: Scrimmage[];
  actions: Actions;
}) {
  const match = teamPattern(sessions);
  if (!match) return null;
  const { first, last, dates } = match;
  const cue = spacingCues[first.note.kind];
  const { visit, busy } = actions;
  return (
    <section className="hone-observed" aria-label="Across scrimmages">
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-observations" />
      )}
      <div className="ho-heading">
        <h2>{cue.title}</h2>
        <span>{plural(dates, "scrimmage")}</span>
      </div>
      <p>{cue.cue}</p>
      <div className="ho-compare">
        {[last, first].map(({ session, note }) => (
          <div className="ho-pair" key={session.date}>
            <div>
              <strong>{dayLabel(session.startsAt, Date.now() / 1000)}</strong>
              <p>{note.read}</p>
            </div>
            {visit && (
              <Button
                disabled={busy}
                aria-label={`Watch ${dayLabel(session.startsAt, Date.now() / 1000)} · ${replayClock(note.at)}`}
                onClick={() =>
                  visit({ page: "scrimmages", game: session.date, at: note.at })
                }
              >
                {replayClock(note.at)}
              </Button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
