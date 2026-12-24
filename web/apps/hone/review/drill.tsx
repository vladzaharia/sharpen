import { ArrowRight, ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button, Menu, MenuItem, Meter } from "../../../../packages/ui/src";
import { development } from "../../../../src/team/coaching/development";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { roleOf } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { relatedSkill, stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import type { HomeProps } from "../hub";
import { DrillPreview } from "../lesson/preview";
import { drillFor } from "../training-choice";

type Path = NonNullable<ReturnType<typeof development>>;

/** The drill for the skill that is shown, how far along it is, and the rest of them. */
export function SkillDrill({
  data,
  staff,
  go,
  send,
  busy,
  focus,
}: Pick<HomeProps, "data" | "staff" | "go" | "send" | "busy"> & {
  focus?: Finding;
}) {
  // Another skill stands here until another finding is chosen above.
  const [other, setOther] = useState(false);
  const position = trainingPosition(data, staff);
  const path = development(data.practice, position);
  if (staff) return null;
  const goalie = focus && roleOf(focus) === "goalie";
  const found = focus && !other ? drillFor(focus.key) : undefined;
  const skill = found ? relatedSkill(found.i, !!goalie) : path?.skill;
  const steps = skill ? stages(skill) : [];
  const done = steps.filter((s) =>
    data.practice.log.some(
      (entry) =>
        entry.people === s.count &&
        entry.goalie === s.net &&
        entry.drills.includes(s.i),
    ),
  ).length;
  const x = found?.x ?? (path && previewDrill(path.step.i, path.step));
  if (!x) return null;
  const i = found?.i ?? path?.step.i ?? 0;
  const detail = found?.detail ?? path?.step.detail;
  const away = skill && exercise(skill.away);
  const cue = found && focus ? topics[focus.key].action : path?.skill.cue;
  const watch = !found && path?.watch;
  const choose = async (id: string) => {
    if (await send({ op: "goal", position, skill: id })) setOther(true);
  };
  const next = !found && path && path.count === path.steps.length && path.next;
  return (
    <>
      <header>
        <div>
          <h2>{x.title}</h2>
          <p>
            {x.minutes} min · {x.players}
            {(goalie || (!found && path?.step.net)) && ` · ${goaliePace(i)}`}
          </p>
        </div>
        <DrillPreview className="hone-frame__drill-map" x={x} />
      </header>
      <p>{cue}</p>
      <p className="hone-frame__drill-target">{x.target}</p>
      {skill && (
        <Meter label="Drills practiced" value={done} max={steps.length} />
      )}
      <div className="hone-frame__drill-go">
        {next ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void choose(next.id)}
          >
            Next skill · {next.title}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => go(i, detail)}>
            Open drill <ArrowRight size={18} aria-hidden />
          </Button>
        )}
        {skill && (
          <Button onClick={() => go("path", skill.id)}>
            All {steps.length} drills
          </Button>
        )}
      </div>
      {watch && (
        <div className="hone-frame__drill-watch">
          <h3>What to watch for</h3>
          <p>{watch}</p>
        </div>
      )}
      <div className="hone-frame__drill-more">
        {away && (
          <Button variant="quiet" onClick={() => go("away", away.id)}>
            TrainAway · {away.title}
          </Button>
        )}
        {path && (
          <Another path={path} shown={skill?.id} busy={busy} choose={choose} />
        )}
      </div>
    </>
  );
}

function Another({
  path,
  shown,
  busy,
  choose,
}: {
  path: Path;
  shown?: string;
  busy?: boolean;
  choose: (id: string) => Promise<void>;
}) {
  return (
    <Menu
      label="Another skill"
      disabled={busy}
      trigger={
        <Button variant="quiet" disabled={busy}>
          Another skill <ChevronDown size={18} aria-hidden />
        </Button>
      }
    >
      {path.options.map(({ skill }) => (
        <MenuItem
          key={skill.id}
          disabled={skill.id === shown}
          onClick={() => void choose(skill.id)}
        >
          {skill.title}
        </MenuItem>
      ))}
    </Menu>
  );
}
