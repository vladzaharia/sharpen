import { ArrowRight } from "lucide-react";
import {
  Button,
  Empty,
  ListRow,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { type Skill, skills, stages } from "../../../../src/training/skills";
import {
  goaliePace,
  goalieSessionPace,
} from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { ToggleGroup } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import { type Selection, SkillLibrary } from "../practice/catalog";
import type { Props } from "./types";

type Go = Props["go"];
function PathList({ goalie, go }: { goalie: boolean; go: Go }) {
  return (
    <section className="hp-stack hp-sessions">
      <div className="hp-line">
        <h2>Skills</h2>
        {!goalie && (
          <Button variant="quiet" onClick={() => go("goalies", "practice")}>
            Goalies
            <ArrowRight size={16} aria-hidden />
          </Button>
        )}
      </div>
      <RowList
        label="Skills"
        cells={{ lead: true, last: true }}
        className="hone-picks"
      >
        {skills
          .filter((p) => p.goalie === goalie)
          .map((p) => {
            const all = stages(p);
            const first = all[0];
            const x = first && previewDrill(first.i, first);
            if (!x) return null;
            return (
              <ListRow
                key={p.id}
                name={p.title}
                lead={<DrillPreview x={x} />}
                meta={`${plural(all.length, "drill")} · ${x.skill}`}
                open={<button type="button" onClick={() => go("path", p.id)} />}
              />
            );
          })}
      </RowList>
    </section>
  );
}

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
}: { skill?: Skill } & Pick<Props, "go" | "data">) {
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
        <SkillLinks skill={skill} go={go} plus={data.hone && data.plus} />
      </section>
    </div>
  );
}

export function IceSkills({
  filters,
  change,
  go,
}: {
  filters: Selection;
  change: (next: Selection) => void;
  go: (page: "goalies" | "path", detail: string) => void;
}) {
  return (
    <SkillLibrary
      filters={filters}
      change={change}
      rows={skills.flatMap((skill) => {
        const all = stages(skill);
        const first = all[0];
        const x = first && previewDrill(first.i, first);
        return x
          ? [
              {
                id: skill.id,
                title: skill.title,
                role: skill.goalie ? "goalie" : "skater",
                choose: () => go("path", skill.id),
                preview: <DrillPreview x={x} />,
                meta: `${plural(all.length, "drill")} · ${x.skill}`,
              },
            ]
          : [];
      })}
      actions={
        <Button onClick={() => go("goalies", "practice")}>
          Goalies <ArrowRight size={16} aria-hidden />
        </Button>
      }
    />
  );
}

export function GoaliePractice({ go, filters, change, data }: Props) {
  const size = filters.group ?? 1;
  const sessions = quickSessions.flatMap((session, i) =>
    session.setup.goalie && session.setup.people === size
      ? [{ session, i }]
      : [],
  );
  return (
    <div className="hp-columns">
      <section className="hp-stack hp-sessions">
        <h2>In the crease</h2>
        <ToggleGroup
          label="People on the ice"
          labels={["Solo", "Pair", "Trio"]}
          active={size - 1}
          set={(i) => change({ ...filters, group: i + 1 })}
        />
        <RowList label="Goalie sessions" cells={{ last: true }}>
          {sessions.map(({ session: s, i }) => (
            <ListRow
              key={i}
              name={s.title}
              meta={[
                `${s.setup.minutes} min`,
                plural(s.drills.length, "drill"),
                goalieSessionPace(s.drills),
              ]
                .filter(Boolean)
                .join(" · ")}
              open={
                <button
                  type="button"
                  onClick={() => go("sessions", String(i))}
                />
              }
            />
          ))}
        </RowList>
        <div className="hp-actions">
          <Button onClick={() => go("library", "goalie")}>Goalie drills</Button>
          {data.plus && data.hone && (
            <Button onClick={() => go("away", "goalie")}>
              TrainAway
              <ArrowRight size={16} aria-hidden />
            </Button>
          )}
        </div>
      </section>
      <PathList goalie go={go} />
    </div>
  );
}
