import { ArrowRight, Dumbbell } from "lucide-react";
import { useContext } from "react";
import {
  Button,
  Empty,
  Group,
  ListRow,
  Panel,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { SKILL_PLAN } from "../../../../src/copy";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { type Skill, stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { PageBack } from "../../../shell/back";
import { PaneContext } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { plural } from "../../../team/format";
import { DrillPreview as Playing } from "../drill-band";
import { DrillStill } from "../film";
import { DrillPreview } from "../lesson/preview";
import library from "../library.css?url";
import { posterLines } from "../library-words";
import { HeavyName } from "../on-ice";
import { Head } from "../one/head";
import { Row, Rows } from "../one/row";
import practice from "../practice/practice.css?url";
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

/** One skill with Hone+: its next drill leads, all of them stand beside it. */
export function SkillPage({
  skill,
  go,
  data,
  staff,
  busy,
  onBack,
}: { skill: Skill } & Pick<
  Props,
  "go" | "data" | "staff" | "busy" | "onBack"
>) {
  const beside = !!useContext(PaneContext);
  const drills = stages(skill).flatMap((step) => {
    const x = previewDrill(step.i, step);
    return x ? [{ ...step, x }] : [];
  });
  const done = new Set(data.practice.log.flatMap((entry) => entry.drills));
  const lead = drills.find(({ i }) => !done.has(i)) ?? drills[0];
  const skated = drills.filter(({ i }) => done.has(i)).length;
  const away = staff ? undefined : exercise(skill.away);
  const list = (
    <div className="hone-library__skill">
      <Group name="Drills">
        <Rows label={skill.title}>
          {drills.map(({ i, detail, x }) => (
            <Row
              key={i + detail}
              item={i + detail}
              back={`drill-${i}`}
              still={<DrillStill drill={x} />}
              name={x.title}
              fact={[
                `${x.minutes} min`,
                x.players,
                skill.goalie && goaliePace(i)?.toLowerCase(),
              ]
                .filter(Boolean)
                .join(", ")}
              onOpen={() => go(i, detail)}
            />
          ))}
        </Rows>
      </Group>
      <div className="hone-library__more">
        {away && (
          <Button disabled={busy} onClick={() => go("away", away.id)}>
            <Dumbbell aria-hidden />
            {away.title}
          </Button>
        )}
        <ToWatch
          create={(self) =>
            iceOffer(
              {
                title: skill.title,
                skill: skill.cue,
                goalie: skill.goalie,
                stages: stages(skill),
              },
              self,
            )
          }
        />
      </div>
    </div>
  );
  return (
    <div className="hone-practice--page hone-library">
      <Styles href={practice} />
      <Styles href={library} />
      <PageBack onBack={onBack} disabled={busy} />
      <div className="shell-place hone-library__place">
        <Head
          id="hone.skill"
          title={skill.title}
          name={<HeavyName name={skill.title} />}
          tone="training"
          back={{ label: "Back", press: onBack }}
          end={
            skated
              ? `${skated} of ${drills.length}`
              : plural(drills.length, "drill")
          }
        >
          {lead && (
            <div className="hone-library__first">
              <div className="hone-library__clip">
                <Playing drill={lead.x} />
              </div>
              <Poster as="p" lines={posterLines(lead.x.title)} cap={0.2} />
              <p className="hone-library__cue">{skill.cue}</p>
              <Button
                variant="primary"
                size="big"
                wide
                disabled={busy}
                onClick={() => go(lead.i, lead.detail)}
              >
                Open drill
              </Button>
            </div>
          )}
        </Head>
      </div>
      {beside ? (
        <Touches below of={skill.id} title={skill.title}>
          {list}
        </Touches>
      ) : (
        list
      )}
    </div>
  );
}
