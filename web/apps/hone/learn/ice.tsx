import { ArrowRight } from "lucide-react";
import {
  Button,
  Empty,
  ListRow,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import { SKILL_PLAN } from "../../../../src/copy";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { type Skill, stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { DrillPreview } from "../lesson/preview";
import { ToWatch } from "../watch";
import { iceOffer } from "../watch-plan";
import type { Props } from "./types";

type Go = Props["go"];
export function SkillLinks({
  skill,
  go,
  plus,
  current,
}: {
  skill: Skill;
  go: Go;
  plus: boolean;
  current?: string;
}) {
  const away = plus && exercise(skill.away);
  return (
    <>
      <RowList
        ordered
        label={skill.title}
        cells={{ lead: true, last: true }}
        className="hone-picks"
      >
        {stages(skill).map((s) => {
          const x = previewDrill(s.i, s);
          if (!x || s.i + s.detail === current) return null;
          return (
            <ListRow
              key={s.i + s.detail}
              item={s.i + s.detail}
              lead={<DrillPreview x={x} />}
              name={x.title}
              meta={[
                `${x.minutes} min`,
                x.players,
                s.net && goaliePace(s.i)?.toLowerCase(),
              ]
                .filter(Boolean)
                .join(", ")}
              open={<button type="button" onClick={() => go(s.i, s.detail)} />}
            />
          );
        })}
      </RowList>
      {away && (
        <RowList label="TrainAway" cells={{ fact: true }}>
          <ListRow
            open={<button type="button" onClick={() => go("away", away.id)} />}
            name={`TrainAway, ${away.title}`}
            fact={<ArrowRight size={16} aria-hidden />}
          />
        </RowList>
      )}
    </>
  );
}

export function SkillDetail({
  skill,
  go,
  data,
  staff,
}: { skill?: Skill } & Pick<Props, "go" | "data" | "staff">) {
  if (!skill)
    return (
      <Empty
        action={
          staff ? (
            <Button onClick={() => go("onice", "skills")}>Skills</Button>
          ) : (
            <Button onClick={() => go("development")}>{SKILL_PLAN}</Button>
          )
        }
      >
        Skill not found
      </Empty>
    );
  const steps = stages(skill);
  const step = steps[0],
    x = step && previewDrill(step.i, step);
  return (
    <div className="hp-columns">
      <section className="hp-stack">
        <p>{skill.cue}</p>
        {x && step && (
          <Panel className="hl-skill">
            <DrillPreview x={x} className="hone-rink-map" />
            <h2>{x.skill}</h2>
            <p>{x.target}</p>
            <Button variant="primary" onClick={() => go(step.i, step.detail)}>
              Open drill
            </Button>
          </Panel>
        )}
      </section>
      <section className="hp-stack">
        <h2>{plural(steps.length, "drill")}</h2>
        <ToWatch
          create={(self) =>
            iceOffer(
              {
                title: skill.title,
                skill: skill.cue,
                goalie: skill.goalie,
                stages: steps,
              },
              self,
            )
          }
        />
        <SkillLinks
          skill={skill}
          go={go}
          plus={!staff && data.hone && data.plus}
        />
      </section>
    </div>
  );
}
