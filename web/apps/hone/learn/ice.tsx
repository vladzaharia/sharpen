import { ArrowRight } from "lucide-react";
import {
  Button,
  Empty,
  ListRow,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import { exercise } from "../../../../src/training/away/session";
import { peakRating } from "../../../../src/training/platform";
import { previewDrill, ratingFor } from "../../../../src/training/practice";
import { type Skill, skills, stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { DrillPreview } from "../lesson/preview";
import { type Selection, SkillLibrary } from "../practice/catalog";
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
              lead={<DrillPreview x={x} />}
              name={x.title}
              meta={[`${x.minutes} min`, x.players, s.net && goaliePace(s.i)]
                .filter(Boolean)
                .join(" · ")}
              open={<button type="button" onClick={() => go(s.i, s.detail)} />}
            />
          );
        })}
      </RowList>
      {away && (
        <Button onClick={() => go("away", away.id)}>
          TrainAway · {away.title}
          <ArrowRight size={16} aria-hidden />
        </Button>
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
      <Empty action={<Button onClick={() => go("onice")}>OnIce</Button>}>
        Skill unavailable.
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

export function IceSkills({
  goalie,
  filters,
  change,
  go,
}: {
  goalie: boolean;
  filters: Selection;
  change: (next: Selection) => void;
  go: (page: "path", detail: string) => void;
}) {
  return (
    <SkillLibrary
      singleRole
      filters={filters}
      change={change}
      rows={skills.flatMap((skill) => {
        const all = stages(skill);
        if (skill.goalie !== goalie) return [];
        const drills = all.flatMap((step) => previewDrill(step.i, step) ?? []);
        const x = drills[0];
        return x
          ? [
              {
                id: skill.id,
                title: skill.title,
                role: skill.goalie ? "goalie" : "skater",
                choose: () => go("path", skill.id),
                rating: peakRating(drills.map((d) => ratingFor(d))),
                minutes: drills.reduce((t, d) => t + d.minutes, 0),
                terms: [
                  skill.cue,
                  ...drills.flatMap((d) => [d.title, d.skill, d.gear]),
                ],
                preview: <DrillPreview x={x} />,
                meta: `${plural(all.length, "drill")} · ${x.skill}`,
              },
            ]
          : [];
      })}
    />
  );
}
