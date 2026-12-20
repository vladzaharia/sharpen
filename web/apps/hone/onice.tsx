import { ArrowRight, ArrowUpRight, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, Panel, RowList } from "../../../packages/ui/src";
import { groupLabel } from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import {
  goaliePace,
  goalieSessionPace,
  summaries,
  validSetup,
} from "../../../src/training/summary";
import { plural } from "../../team/format";
import { when } from "./data";
import type { HomeProps as Props } from "./hub";
import { DrillPreview } from "./lesson/preview";
import { canSave, draftOf } from "./practice/session";
import { type choices, setupCode, suggestedSessions } from "./training-choice";

function Shortcut({ go, children }: { go: () => void; children: ReactNode }) {
  return (
    <Button variant="quiet" onClick={go}>
      {children}
      <ArrowUpRight size={16} aria-hidden />
    </Button>
  );
}

type Selection = ReturnType<typeof choices>;

export function Feature({
  data,
  go,
  staff,
  selection,
  busy,
}: Props & { selection: Selection }) {
  const { lead } = selection;
  if (!lead) return null;
  const { i, x } = lead;
  const plan = data.practice.plan;
  const start =
    plan &&
    plan.drills.length > 0 &&
    plan.drills[0] === i &&
    canSave(draftOf(plan));
  return (
    <Panel className="hone-feature">
      <div className="hone-lead">
        <h2>{x.title}</h2>
        <p className="hone-duration">
          <strong>{x.minutes} min</strong> · {x.players}
          {x.selectedGoalie && ` · ${goaliePace(i)}`}
          {start && (
            <span className="hone-upcoming">
              Drill 1 of {plan.drills.length} · {plan.minutes} min session
            </span>
          )}
        </p>
      </div>
      <DrillPreview className="hone-rink-map" x={x} />
      <div className="hone-focus">
        <p>{x.steps[0]}</p>
        <p className="hone-meta">{x.target}</p>
      </div>
      <div className="hone-feature-actions">
        {start ? (
          <Button variant="primary" disabled={busy} onClick={() => go("skate")}>
            <Play size={17} aria-hidden />{" "}
            {staff ? "Run practice" : "Start session"}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => go(i, setupCode(x))}>
            Open drill
            <ArrowRight size={18} aria-hidden />
          </Button>
        )}
        <Button onClick={() => go("plan")}>
          {staff ? "Group plan" : "My plan"}
        </Button>
      </div>
    </Panel>
  );
}

export function Drills({
  data,
  go,
  busy,
  send,
  selection,
  includeLead,
}: Props & { selection: Selection; includeLead?: boolean }) {
  const state = data.practice;
  const goalie =
    state.plan?.goalie ?? selection.lead?.x.selectedGoalie ?? false;
  const total = summaries.filter((_, i) =>
    [1, 2, 3].some((people) => validSetup(i, people, goalie)),
  ).length;
  const picks =
    includeLead && selection.lead
      ? [selection.lead, ...selection.more]
      : selection.more;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Drills</h2>
        <Button
          onClick={() => (goalie ? go("goalies", "basics") : go("basics"))}
        >
          Basics
        </Button>
        <Shortcut
          go={() => (goalie ? go("goalies", "library") : go("library"))}
        >
          View all {total}
        </Shortcut>
      </div>
      {picks.length > 0 && (
        <RowList
          className="hone-picks"
          label="Drills"
          cells={{ lead: true, last: true }}
        >
          {picks.map(({ i, x }) => {
            const saved = state.favorites.includes(i);
            return (
              <ListRow
                key={i}
                lead={<DrillPreview x={x} />}
                name={x.title}
                open={
                  <button type="button" onClick={() => go(i, setupCode(x))} />
                }
                meta={
                  <>
                    {x.minutes} min · {x.players}
                    {x.selectedGoalie && ` · ${goaliePace(i)}`}
                  </>
                }
                menu={
                  <Button
                    variant="quiet"
                    disabled={busy}
                    aria-pressed={saved}
                    aria-label={`${saved ? "Remove from saved" : "Save"} · ${x.title}`}
                    onClick={() =>
                      void send({ op: "favorite", drill: i, save: !saved })
                    }
                  >
                    {saved ? "Saved" : "Save"}
                  </Button>
                }
              />
            );
          })}
        </RowList>
      )}
    </section>
  );
}

export function PracticeLinks({
  data,
  staff,
  go,
  selection,
  withPlan,
}: Props & { selection: Selection; withPlan?: boolean }) {
  const { practice: p } = data;

  const picks = suggestedSessions(data, staff, selection);
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Sessions</h2>
        <Shortcut go={() => go("sessions")}>
          View all {quickSessions.length}
        </Shortcut>
      </div>
      <RowList label="Sessions" cells={{ last: true }}>
        {withPlan && (
          <ListRow
            name={staff ? "Group plan" : "My plan"}
            meta={
              p.plan
                ? `${p.plan.minutes} min · ${plural(p.plan.drills.length, "drill")}`
                : "Solo, pairs or trios"
            }
            open={<button type="button" onClick={() => go("plan")} />}
          />
        )}
        {picks.map(({ i, item: { title, setup, drills } }) => (
          <ListRow
            key={i}
            name={title}
            meta={
              <>
                {setup.minutes} min · {groupLabel(setup.people, setup.goalie)} ·{" "}
                {plural(drills.length, "drill")}
                {setup.goalie && ` · ${goalieSessionPace(drills)}`}
              </>
            }
            open={
              <button type="button" onClick={() => go("sessions", String(i))} />
            }
          />
        ))}
        {p.shared.length > 0 && (
          <ListRow
            name="Shared plans"
            meta={plural(p.shared.length, "plan")}
            open={<button type="button" onClick={() => go("shared")} />}
          />
        )}
        {!staff && (
          <ListRow
            name="Training log"
            meta={
              p.log[0]
                ? `${when(p.log[0].at)} · ${p.log[0].minutes} min`
                : "No sessions yet"
            }
            open={<button type="button" onClick={() => go("log")} />}
          />
        )}
      </RowList>
    </section>
  );
}
