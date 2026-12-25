import { Dumbbell } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  Empty,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { exerciseRating } from "../../../../src/training/away/session";
import {
  type AwaySkill,
  awaySkill,
  awaySkills,
} from "../../../../src/training/away/skills";
import { compareTraining, peakRating } from "../../../../src/training/platform";
import { previewDrill } from "../../../../src/training/practice";
import { skills as onIce, stages } from "../../../../src/training/skills";
import { plural } from "../../../team/format";
import { MovingStage } from "../away/moving";
import { DrillStill } from "../film/drills";
import { SortMenu } from "../find";
import { useWide } from "../replay/use-wide";
import { FiltersTask, sortsOf, used } from "./filters";
import {
  type Filters,
  HARD,
  lineOf,
  linesOf,
  lower,
  ofKey,
  ROW,
  type Room,
  TENSE,
} from "./model";
import { Beside, LineRow, Pic, Place, Watch } from "./parts";
import { type Browse, Seek, Yours } from "./workouts";

const movesOf = (skill: AwaySkill) => skill.moves;
export function browseSkills(f: Filters) {
  const words = (f.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const rated = (s: AwaySkill) => peakRating(movesOf(s).map(exerciseRating));
  return awaySkills
    .filter((s) => {
      const { difficulty, intensity } = rated(s);
      const text =
        `${s.title} ${s.cue} ${movesOf(s).map((x) => `${x.title} ${x.muscles}`)}`.toLowerCase();
      return (
        (!f.role || s.role === f.role) &&
        words.every((w) => text.includes(w)) &&
        (!f.level || HARD[difficulty] === HARD[levelAt(f.level)]) &&
        (!f.intensity || TENSE[intensity] === TENSE[effortAt(f.intensity)])
      );
    })
    .sort((a, b) =>
      compareTraining(
        {
          title: a.title,
          minutes: ofKey(a.workout)?.minutes,
          rating: rated(a),
        },
        {
          title: b.title,
          minutes: ofKey(b.workout)?.minutes,
          rating: rated(b),
        },
        f.sort ?? "Easiest",
        f.query ?? "",
      ),
    );
}
const levelAt = (v: string) =>
  ["", "Beginner", "Intermediate", "Advanced"].indexOf(v);
const effortAt = (v: string) => ["", "Low", "Moderate", "High"].indexOf(v);

type Ice = { ice: (skill: string) => void };
function Hero({
  skill,
  open,
  ice,
  as,
  lede,
  children,
}: {
  skill: AwaySkill;
  as?: "h1";
  lede?: ReactNode;
  children?: ReactNode;
} & Ice &
  Pick<Room, "open">) {
  const [time, move] = useState(0);
  const [playing] = useState(
    () => !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const work = ofKey(skill.workout);
  const drill = onIce.find((s) => s.id === skill.onIce);
  const stage = drill && stages(drill)[0];
  const rink =
    stage && previewDrill(stage.i, { count: stage.count, net: stage.net });
  const first = skill.moves[0];
  return (
    <>
      <div className="hone-workouts__twin">
        <div className="hone-workouts__twin-gym">
          {first && (
            <MovingStage
              id={first.id}
              label={first.title}
              time={time}
              playing={playing}
              move={move}
              press={() => open(first.id)}
              opens
            />
          )}
        </div>
        {drill && (
          <button
            type="button"
            className="hone-workouts__twin-ice"
            aria-label={`On the ice: ${lower(drill.title)}`}
            onClick={() => ice(skill.onIce)}
          >
            {rink && <DrillStill drill={rink} />}
          </button>
        )}
      </div>
      <Poster as={as} lede={lede} lines={linesOf(skill.title)} cap={0.13} />
      <p className="hone-workouts__cue">{skill.cue}</p>
      <Foot>
        {work && (
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => open(work.id)}
          >
            <span className="hone-workouts__two">
              <span>
                <Dumbbell aria-hidden />
                {work.name}
              </span>
              <b>{work.minutes} min</b>
            </span>
          </Button>
        )}
        {drill && (
          <Button wide onClick={() => ice(skill.onIce)}>
            On the ice: {lower(drill.title)}
          </Button>
        )}
        {children}
      </Foot>
    </>
  );
}
function SkillRow({ skill, open }: { skill: AwaySkill } & Pick<Room, "open">) {
  const first = skill.moves[0];
  return (
    <ListRow
      className="hone-workouts__row"
      open={<button type="button" onClick={() => open(`skill-${skill.id}`)} />}
      lead={first && <Pic id={first.id} />}
      name={skill.title}
      meta={`${plural(skill.moves.length, "exercise")}, ${ofKey(skill.workout)?.name ?? ""}`}
    />
  );
}

export function Skills(room: Browse & Ice) {
  const { busy, open, back, browse, filters, filter, ice } = room;
  const [asked, ask] = useState(false);
  const wide = useWide();
  const skill = awaySkill(room.role === "goalie" ? "push" : "starts");
  const list = browseSkills(filters);
  if (!skill) return null;
  return (
    <Place
      tab="skills"
      className="hone-workouts__skill"
      {...{ back, busy, browse }}
      field={
        <Hero
          {...{ skill, open, ice }}
          lede={
            <>
              <span>Gym and ice</span>
              <small>{plural(skill.moves.length, "exercise")}</small>
            </>
          }
        />
      }
    >
      <Group
        name="All skills"
        fact={String(list.length)}
        action={
          <SortMenu
            sort={filters.sort ?? "Easiest"}
            options={sortsOf("skills")}
            setSort={(sort) => filter({ ...filters, sort })}
          />
        }
      >
        <Seek
          label="Search skills"
          {...{ filters, filter, count: used(filters, room.role) }}
          more={() => ask(true)}
        />
        {list.length ? (
          <RowList label="Skills" cells={ROW}>
            {list.map((s) => (
              <SkillRow key={s.id} skill={s} open={open} />
            ))}
          </RowList>
        ) : (
          <Empty
            action={
              <Button onClick={() => filter({ role: room.role })}>
                Clear filters
              </Button>
            }
          >
            No skills match
          </Empty>
        )}
      </Group>
      {wide && <Yours {...room} />}
      {asked && (
        <FiltersTask
          {...{ filters, filter, role: room.role }}
          kind="skills"
          count={(f) => browseSkills(f).length}
          close={() => ask(false)}
        />
      )}
    </Place>
  );
}

export function Skill({ skill, ...room }: Room & Ice & { skill: AwaySkill }) {
  const { state, busy, open, back, browse, ice } = room;
  const work = ofKey(skill.workout);
  const more = awaySkills
    .filter((s) => s.role === skill.role && s.id !== skill.id)
    .slice(0, 3);
  return (
    <Place
      title="Gym and ice"
      named
      className="hone-workouts__skill"
      {...{ back, busy, browse }}
      fact={plural(skill.moves.length, "exercise")}
      field={
        <Hero key={skill.id} as="h1" {...{ skill, open, ice }}>
          {work && (
            <Watch
              {...{ state, busy, skill }}
              sheet={work.sheet}
              name={work.name}
            />
          )}
        </Hero>
      }
    >
      <Beside of="Skill" title={skill.title}>
        <Group name="Exercises" fact={String(skill.moves.length)}>
          <RowList label="Exercises" cells={ROW}>
            {movesOf(skill).map((x) => (
              <LineRow key={x.id} line={lineOf(x)} open={open} />
            ))}
          </RowList>
        </Group>
        <Group name="More skills">
          <RowList label="More skills" cells={ROW}>
            {more.map((s) => (
              <SkillRow key={s.id} skill={s} open={open} />
            ))}
          </RowList>
        </Group>
      </Beside>
    </Place>
  );
}
