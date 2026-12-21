import { ArrowRight } from "lucide-react";
import { Button, Meter, Panel, SelectField } from "../../../packages/ui/src";
import { development } from "../../../src/team/coaching/development";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { exercise } from "../../../src/training/away/session";
import { previewDrill } from "../../../src/training/practice";
import { goaliePace } from "../../../src/training/summary";
import type { HomeProps } from "./hub";
import { DrillPreview } from "./lesson/preview";

export function PositionPicker({ data, send, busy }: HomeProps) {
  const active = data.practice.position;
  return (
    <fieldset aria-label="Coaching view" className="hone-views">
      {(["skater", "goalie"] as const).map((position) => {
        const label = position === "goalie" ? "Goalies" : "Skaters";
        return (
          <Button
            key={position}
            aria-label={`Hone+ for ${label}`}
            aria-pressed={active === position}
            variant={active === position ? "primary" : "secondary"}
            disabled={busy}
            onClick={() => {
              if (active !== position) void send({ op: "position", position });
            }}
          >
            {label}
          </Button>
        );
      })}
    </fieldset>
  );
}

export function Development({ data, staff, go, send, busy }: HomeProps) {
  const role = trainingPosition(data, staff);
  const path = development(data.practice, role);
  if (staff || !path) return null;
  const { skill, steps, step, options, count, watch, next } = path;
  const x = previewDrill(step.i, step);
  if (!x) return null;
  const away = exercise(skill.away);
  const choose = (skill: string) =>
    void send({ op: "goal", position: role, skill });
  return (
    <section className="hone-column">
      <SelectField
        label="Skill to build"
        value={skill.id}
        disabled={busy}
        options={options.map((o) => ({
          value: o.skill.id,
          label: o.skill.title,
        }))}
        onValueChange={choose}
      />
      <Panel className="hone-feature">
        <div className="hone-lead">
          <h2>{x.title}</h2>
          <p className="hone-duration">
            <strong>{x.minutes} min</strong> · {x.players}
            {step.net && ` · ${goaliePace(step.i)}`}
          </p>
        </div>
        <DrillPreview className="hone-rink-map" x={x} />
        <div className="hone-focus">
          <p>{skill.cue}</p>
          <p className="hone-meta">{x.target}</p>
          <Meter label="Drills practiced" value={count} max={steps.length} />
        </div>
        <div className="hone-feature-actions">
          {count === steps.length ? (
            <Button
              disabled={busy}
              variant="primary"
              onClick={() => choose(next.id)}
            >
              Next skill · {next.title}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => go(step.i, step.detail)}>
              Open drill <ArrowRight size={18} aria-hidden />
            </Button>
          )}
          <Button onClick={() => go("path", skill.id)}>
            All {steps.length} drills
          </Button>
        </div>
      </Panel>
      <div className="hone-focus">
        <h2>What to watch for</h2>
        <p>{watch}</p>
      </div>
      {away && (
        <div className="hone-feature-actions">
          <Button onClick={() => go("away", away.id)}>
            TrainAway · {away.title}
          </Button>
        </div>
      )}
    </section>
  );
}
