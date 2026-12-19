import { Play } from "lucide-react";
import {
  Button,
  ListRow,
  Meter,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { groupLabel, previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { goalieSessionPace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { DrillPreview } from "../lesson/preview";
import { PlannerStyles, SessionDrills } from "./planner";
import type { Draft, OpenDrill, Skate } from "./session";

const groups = ["All sessions", "Solo", "Pair", "Trio", "Goalie", "Basics"];
export function SessionLibrary({
  filter,
  change,
  choose,
}: {
  filter: string;
  change: (value: string) => void;
  choose: (index: number) => void;
}) {
  const matches = quickSessions.flatMap(({ title, setup, drills }, i) => {
    const { people, goalie } = setup;
    const include =
      filter === groups[0] ||
      filter === groups[people] ||
      (filter === "Goalie" && goalie) ||
      (filter === "Basics" && setup.basics);
    const first = drills[0];
    const x =
      first === undefined
        ? null
        : previewDrill(first, { count: people, net: goalie });
    return include && x ? [{ i, x, title, drills, setup }] : [];
  });
  return (
    <section className="hp-stack hp-sessions">
      <div className="hp-line">
        <h2 aria-live="polite">{plural(matches.length, "session")}</h2>
        <SelectField
          label="Show"
          hideLabel
          value={filter}
          options={groups.map((value) => ({ value, label: value }))}
          onValueChange={change}
        />
      </div>
      <RowList
        label="Sessions"
        className="hone-picks"
        cells={{ lead: true, last: true }}
      >
        {matches.map(({ i, x, title, setup, drills }) => (
          <ListRow
            key={i}
            name={title}
            lead={<DrillPreview x={x} />}
            meta={
              <>
                <strong>{setup.minutes} min</strong> ·{" "}
                {groupLabel(setup.people, setup.goalie)} ·{" "}
                {plural(drills.length, "drill")}
                {setup.goalie && ` · ${goalieSessionPace(drills)}`}
              </>
            }
            open={<button type="button" onClick={() => choose(i)} />}
          />
        ))}
      </RowList>
    </section>
  );
}
export function SessionDetail({
  session,
  open,
  edit,
  start,
  busy,
}: {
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
            Start session
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              edit({ op: "edit", setup, drills, participants: [] })
            }
          >
            Edit plan
          </Button>
        </div>
      </section>
      <SessionDrills session={{ people, goalie, drills }} open={open} />
    </div>
  );
}
