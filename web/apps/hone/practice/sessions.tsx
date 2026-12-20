import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Meter, Toggle } from "../../../../packages/ui/src";
import {
  compareTraining,
  effortLabels,
  levels,
  matchesWords,
} from "../../../../src/training/platform";
import { groupLabel, previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { goalieSessionPace, summaries } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { TrainingStats } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import { ToWatch } from "../watch";
import { iceOffer, iceSession } from "../watch-plan";
import {
  Catalog,
  Choice,
  fitsTime,
  fitsTraining,
  lengths,
  type RatedRow,
  RatingFilters,
  type Selection,
  TrainingList,
} from "./catalog";
import { PlannerStyles, SessionDrills } from "./planner";
import type { Draft, OpenDrill, Skate } from "./session";

const groups = ["Any size", "Solo", "Pair", "Trio"];
const times = lengths.filter((label) =>
  quickSessions.some((s) => fitsTime(s.setup.minutes, label)),
);
export type SessionFilters = Selection & { group?: string; basics?: boolean };

export function SessionLibrary({
  filters: f,
  change,
  choose,
  goalie: onlyGoalies = false,
  actions,
}: {
  goalie?: boolean;
  actions?: ReactNode;
  filters: SessionFilters;
  change: (value: SessionFilters) => void;
  choose: (index: number) => void;
}) {
  const patch = (next: SessionFilters) => change({ ...f, ...next });
  const matches = quickSessions
    .flatMap<RatedRow>(({ title, setup, drills, rating }, i) => {
      if (onlyGoalies && !setup.goalie) return [];
      const { people, goalie, minutes, basics } = setup;
      if ((f.basics && !basics) || (f.group && f.group !== groups[people]))
        return [];
      const first = drills[0];
      const x =
        first === undefined
          ? null
          : previewDrill(first, { count: people, net: goalie });
      if (!x) return [];
      const role = goalie ? "goalie" : "skater";
      const group = groups[people];
      const pace = goalie ? goalieSessionPace(drills) : undefined;
      if (
        !matchesWords(f.query ?? "", [
          title,
          role,
          group,
          pace,
          levels[rating.difficulty],
          effortLabels[rating.intensity],
          basics ? "basics" : "",
          ...drills.flatMap((d) => [
            summaries[d]?.title,
            summaries[d]?.skill,
            summaries[d]?.gear,
          ]),
        ])
      )
        return [];
      const row: RatedRow = {
        id: String(i),
        title,
        role,
        rating,
        minutes,
        choose: () => choose(i),
        preview: <DrillPreview x={x} />,
        meta: [group, plural(drills.length, "drill"), pace]
          .filter(Boolean)
          .join(" · "),
      };
      return fitsTraining(row, f) ? [row] : [];
    })
    .sort((a, b) => compareTraining(a, b, f.sort, f.query));
  const count = [f.level, f.intensity, f.group, f.duration, f.basics].filter(
    Boolean,
  ).length;
  return (
    <Catalog
      item="session"
      total={matches.length}
      query={f.query}
      setQuery={(query) => patch({ query })}
      sort={f.sort}
      setSort={(sort) => patch({ sort })}
      actions={actions}
      narrow={count}
      expanded={f.expanded}
      toggle={() => patch({ expanded: !f.expanded })}
      filters={
        <>
          <Choice
            label="Group"
            value={f.group}
            options={groups}
            set={(value) =>
              patch({ group: value === groups[0] ? undefined : value })
            }
          />
          <RatingFilters filters={f} patch={patch} lengths={times} />
          <Toggle
            pressed={!!f.basics}
            onPressedChange={(basics) => patch({ basics })}
          >
            Basics
          </Toggle>
        </>
      }
      clear={
        !!(f.query || count) &&
        (() => change({ expanded: f.expanded, sort: f.sort }))
      }
    >
      <TrainingList rows={matches} label="Sessions" singleRole={onlyGoalies} />
    </Catalog>
  );
}

export function SessionDetail({
  staff,
  session,
  open,
  edit,
  start,
  busy,
}: {
  staff: boolean;
  session: (typeof quickSessions)[number];
  open: OpenDrill;
  edit: (draft: Draft) => void;
  start: (skate: Skate) => void;
  busy: boolean;
}) {
  const { drills, setup, work } = session;
  const { people, minutes, goalie } = setup;
  return (
    <div className="hp-columns hp-preset">
      <PlannerStyles />
      <section className="hp-stack">
        <h2>
          {minutes} min · {groupLabel(people, goalie)}
          {goalie && ` · ${goalieSessionPace(drills)}`}
        </h2>
        <TrainingStats rating={session.rating} detail />
        <Meter
          label={plural(drills.length, "drill")}
          value={work}
          max={minutes}
          valueText={`${work} of ${minutes} min`}
        />
        <p className="hp-meta">{minutes - work} min for warm-up and resets</p>
        <div className="hp-actions">
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => start({ people, goalie, drills, participants: [] })}
          >
            <Play size={16} aria-hidden />
            {staff ? "Run practice" : "Start session"}
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              edit({ op: "edit", setup, drills, participants: [] })
            }
          >
            Edit plan
          </Button>
          <ToWatch
            create={(self) =>
              iceOffer(iceSession(session.title, drills, people, goalie), self)
            }
          />
        </div>
      </section>
      <SessionDrills session={{ people, goalie, drills }} open={open} />
    </div>
  );
}
