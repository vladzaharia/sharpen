import { ArrowRight, ChevronRight } from "lucide-react";
import { Button, ListRow, Meter, RowList } from "../../../../packages/ui/src";
import { DONE_TODAY, NEXT_STEP, SKILL_PLAN } from "../../../../src/copy";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { stepKey } from "../../../../src/team/coaching/rating-types";
import { roleOf } from "../../../../src/team/coaching/reads";
import { stepCard } from "../../../../src/team/coaching/step-card";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import { exercise } from "../../../../src/training/away/session";
import { relatedSkill, stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import type { HomeProps } from "../hub";
import { DrillPreview } from "../lesson/preview";
import { Rated } from "../rated";
import { drillFor } from "../training-choice";

type Props = Pick<HomeProps, "data" | "staff" | "go" | "busy">;

/** The drill for the finding that is shown, or the player's next step. */
export function SkillDrill({ focus, ...props }: Props & { focus?: Finding }) {
  if (props.staff) return null;
  const found = focus && drillFor(focus.key);
  return (
    <>
      {found ? (
        <Found {...props} focus={focus} found={found} />
      ) : (
        <Step {...props} />
      )}
      <div className="hone-frame__drill-more">
        <RowList label={SKILL_PLAN} cells={{ fact: true }}>
          <ListRow
            open={
              <button
                type="button"
                disabled={props.busy}
                onClick={() => props.go("development")}
              />
            }
            name={SKILL_PLAN}
            fact={<ChevronRight aria-hidden />}
          />
        </RowList>
      </div>
    </>
  );
}

function Step({ data, go, busy }: Props) {
  const card = stepCard(data, trainingPosition(data, false));
  if (!card) return null;
  const { step, line, x, drill, detail, exercise: move } = card;
  const pace = x.selectedGoalie
    ? `, ${goaliePace(drill.i)?.toLowerCase()}`
    : "";
  return (
    <>
      <header>
        <div>
          <h2>{NEXT_STEP}</h2>
          <p>{line}</p>
        </div>
        <DrillPreview className="hone-frame__drill-map" x={x} />
      </header>
      <h3>{step.name}</h3>
      <p>{step.cue}</p>
      <p>{step.question}</p>
      <div className="hone-frame__drill-go">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => go(drill.i, detail)}
        >
          {x.title} <ArrowRight size={18} aria-hidden />
        </Button>
        <Button disabled={busy} onClick={() => go("away", move.id)}>
          {exercise(move.id)?.title}
        </Button>
      </div>
      <Rated kind="step" subject={stepKey(step.id, drill.id)}>
        <p className="hone-frame__drill-target">
          {drill.done ? DONE_TODAY : `${x.minutes} min, ${x.players}${pace}`}
        </p>
      </Rated>
    </>
  );
}

function Found({
  data,
  go,
  focus,
  found: { i, x, detail },
}: Props & {
  focus: Finding;
  found: NonNullable<ReturnType<typeof drillFor>>;
}) {
  const goalie = roleOf(focus) === "goalie";
  const skill = relatedSkill(i, goalie);
  const steps = skill ? stages(skill) : [];
  const done = steps.filter((s) =>
    data.practice.log.some(
      (entry) =>
        entry.people === s.count &&
        entry.goalie === s.net &&
        entry.drills.includes(s.i),
    ),
  ).length;
  const away = skill && exercise(skill.away);
  return (
    <>
      <header>
        <div>
          <h2>{x.title}</h2>
          <p>
            {x.minutes} min, {x.players}
            {goalie && `, ${goaliePace(i)?.toLowerCase()}`}
          </p>
        </div>
        <DrillPreview className="hone-frame__drill-map" x={x} />
      </header>
      <p>{topics[focus.key].action}</p>
      <p className="hone-frame__drill-target">{x.target}</p>
      {skill && (
        <Meter label="Drills practiced" value={done} max={steps.length} />
      )}
      <div className="hone-frame__drill-go">
        <Button variant="primary" onClick={() => go(i, detail)}>
          Open drill <ArrowRight size={18} aria-hidden />
        </Button>
        {skill && (
          <Button onClick={() => go("path", skill.id)}>
            All {steps.length} drills
          </Button>
        )}
        {away && (
          <Button variant="quiet" onClick={() => go("away", away.id)}>
            TrainAway, {away.title}
          </Button>
        )}
      </div>
    </>
  );
}
