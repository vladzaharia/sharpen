import { Check, Layers, Play, Plus, Timer } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { Button, Poster, Toggle } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { LOG, START_SESSION, STEPS } from "../../../src/copy";
import type {
  Learning,
  LearningJump,
} from "../../../src/team/coaching/learning-types";
import { filmClock } from "../../../src/team/film-facts";
import { effortLabels, levels } from "../../../src/training/platform";
import { ratingFor } from "../../../src/training/practice";
import { goaliePace } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { DrillStill, FilmStill } from "./film";
import css from "./library.css?url";
import { Find, type Pick } from "./library-find";
import { LogPage } from "./library-log";
import {
  type FilmNote,
  filmNote,
  iceLine,
  type NextIce,
  nextSession,
} from "./library-next";
import { AddDrill, Cut, Strip } from "./library-strip";
import {
  drillsOf,
  GROUPS,
  groupWord,
  nearest,
  posterLines,
  type SessionFilters,
  type SessionRow,
  type SkillRow,
  sessionRows,
  skillRows,
  TIMES,
} from "./library-words";
import { PlusMark } from "./mark";
import { HeavyName } from "./on-ice";
import { Head } from "./one/head";
import { Row, Rows } from "./one/row";
import { Start } from "./one/start";
import { lengths, type Selection, type TrainingPage } from "./practice/catalog";
import {
  allDrills,
  drillCategories,
  type Filters,
  search,
  sizes,
  spaces,
} from "./practice/library";
import type {
  DrillChoice,
  Editor,
  PlanActions,
  Skate,
} from "./practice/session";

const TABS = {
  sessions: "Sessions",
  skills: "Skills",
  library: "Drills",
  log: LOG,
} as const;

type Props = {
  tab: TrainingPage;
  side: React.ReactNode;
  /** The plan's bar, where no pane stands beside the page. */
  foot: React.ReactNode;
  title: string;
  goalie: boolean;
  setGoalie: (on: boolean) => void;
  editor: Editor;
  actions: PlanActions;
  browse: (tab: TrainingPage) => void;
  back: () => void;
  start: (skate: Skate) => void;
  openSession: (index: number) => void;
  openSkill: (id: string) => void;
  sessions: SessionFilters;
  setSessions: (next: SessionFilters) => void;
  skills: Selection;
  setSkills: (next: Selection) => void;
  drills: Filters;
  setDrills: (next: Filters) => void;
  goalieReview?: () => void;
  offIce?: () => void;
  nextIce?: NextIce;
  /** What the film showed. Hone+ only. */
  learning?: Learning;
  now?: number;
  watch?: (jump: LearningJump) => void;
};

/** The library of ice time: sessions, skills, drills and what was skated. */
export function TrainingLibrary(props: Props) {
  const { tab, title, editor, actions, back, browse } = props;
  useTop("accent");
  const tabs = (
    <Slab
      label={title}
      options={(Object.keys(TABS) as TrainingPage[])
        .filter((value) => value !== "log" || !editor.staff)
        .map((value) => ({ value, label: TABS[value] }))}
      value={tab}
      onChange={(next: TrainingPage) => {
        if (next !== tab && !actions.busy) browse(next);
      }}
    />
  );
  return (
    <div className="hone-library">
      <Styles href={css} />
      <PageBack onBack={back} disabled={actions.busy} />
      {props.side}
      {tab === "sessions" ? (
        <Sessions {...props} tabs={tabs} />
      ) : tab === "skills" ? (
        <Skills {...props} tabs={tabs} />
      ) : tab === "library" ? (
        <Drills {...props} tabs={tabs} />
      ) : (
        <LogPage
          editor={editor}
          open={actions.open}
          head={(children) => (
            <Top title={title} tabs={tabs}>
              {children}
            </Top>
          )}
          pick={() => browse("sessions")}
          goalie={props.goalie}
          openSession={props.openSession}
        />
      )}
      {props.foot}
    </div>
  );
}
type View = Props & { tabs: React.ReactNode };

/** All four lists stand under the menu's own word, the tabs along its whole
 * length. */
function Top({
  title,
  tabs,
  children,
}: {
  title: string;
  tabs: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="shell-place hone-library__place">
      <Head
        id="onice"
        title={title}
        name={<HeavyName name={title} />}
        tone="training"
        sign={<Layers />}
        bar={tabs}
      >
        {children}
      </Head>
    </div>
  );
}

const GoalieChip = ({ goalie, setGoalie }: Props) => (
  <>
    <Toggle pressed={goalie} onPressedChange={setGoalie}>
      Goalie
    </Toggle>
    <i className="hone-library__rule" aria-hidden />
  </>
);

function Sessions(props: View) {
  const { goalie, sessions: f, setSessions, actions, tabs } = props;
  const { plan, busy } = actions;
  const patch = (next: SessionFilters) => setSessions({ ...f, ...next });
  const rows = sessionRows(f, goalie);
  const narrow = [f.level, f.intensity, f.group, f.duration, f.basics].filter(
    Boolean,
  ).length;
  const looking = !!f.query?.trim() || narrow > 0;
  // The session for your next ice leads; your own plan stands beside it.
  const lead = nextSession(
    sessionRows({}, goalie),
    props.editor.state.priorities,
  );
  const ice = iceLine(props.nextIce, props.editor.staff);
  const note =
    lead &&
    filmNote(
      props.learning?.cards,
      lead.session.drills,
      props.now ?? 0,
      props.nextIce?.timeZone,
    );
  const shown = looking ? rows : rows.filter((row) => row.i !== lead?.i);
  const pick = (
    label: string,
    key: "group" | "level" | "intensity" | "duration",
    options: readonly string[],
  ): Pick => ({
    label,
    options,
    value: f[key],
    set: (value) => patch({ [key]: value }),
  });
  return (
    <>
      <Top title={props.title} tabs={tabs}>
        {lead && (
          <div className="hone-library__first">
            <Strip
              drills={drillsOf(lead.session.drills, lead.session.setup)}
              open={actions.open}
              film={<FilmCut note={note} watch={props.watch} />}
            />
            <Poster
              as="p"
              lede={
                <>
                  <span>{lead.minutes} min</span>
                  {note ? (
                    <small className="hone-library__saw">
                      <PlusMark label="Hone+" />
                      {note.words}
                    </small>
                  ) : (
                    ice && <small>{ice}</small>
                  )}
                </>
              }
              lines={posterLines(lead.title)}
              cap={lead.title.length < 15 ? 0.25 : 0.2}
            />
            <div className="hone-library__duo">
              <Button
                variant="primary"
                size="big"
                disabled={busy}
                onClick={() =>
                  props.start({
                    people: lead.session.setup.people,
                    goalie: lead.session.setup.goalie,
                    drills: lead.session.drills,
                    participants: [],
                  })
                }
              >
                <Play aria-hidden />
                {START_SESSION}
              </Button>
              <Button size="big" onClick={() => props.openSession(lead.i)}>
                See drills
              </Button>
            </div>
          </div>
        )}
      </Top>
      <Find
        find={{
          item: "session",
          total: rows.length,
          query: f.query ?? "",
          setQuery: (query) => patch({ query }),
          sort: f.sort,
          setSort: (sort) => patch({ sort }),
          picks: [
            pick("Group", "group", GROUPS),
            pick("Difficulty", "level", levels),
            pick("Intensity", "intensity", effortLabels),
            pick("Length", "duration", TIMES),
          ],
          narrow,
          clear: (query) => setSessions({ sort: f.sort, query }),
        }}
        chips={
          <>
            <GoalieChip {...props} />
            {GROUPS.slice(1).map((group) => (
              <Toggle
                key={group}
                pressed={f.group === group}
                onPressedChange={(on) =>
                  patch({ group: on ? group : undefined })
                }
              >
                {group}
              </Toggle>
            ))}
            <Toggle
              pressed={!!f.basics}
              onPressedChange={(basics) => patch({ basics })}
            >
              Basics
            </Toggle>
            {goalie && props.goalieReview && (
              <Button disabled={busy} onClick={props.goalieReview}>
                Reviews
              </Button>
            )}
            {goalie && props.offIce && (
              <Button disabled={busy} onClick={props.offIce}>
                TrainAway
              </Button>
            )}
          </>
        }
        closest={
          <Closest>
            <SessionList
              rows={nearest(
                f,
                { sort: f.sort },
                ["group", "level", "intensity", "duration", "basics"],
                (next) => sessionRows(next, goalie),
                (row) => row.i,
              )}
              openSession={props.openSession}
            />
          </Closest>
        }
      >
        <SessionList rows={shown} openSession={props.openSession} />
      </Find>
    </>
  );
}

/** The moment the words speak of, ahead of the session's drills. */
function FilmCut({
  note,
  watch,
}: {
  note?: FilmNote;
  watch?: (jump: LearningJump) => void;
}) {
  const jump = note?.jump;
  if (!jump) return null;
  const time = filmClock(jump.at);
  return (
    <button
      type="button"
      className="hone-library__cut hone-library__cut--film"
      style={{ "--m": 8 } as CSSProperties}
      aria-label={`Watch the clip, ${time}`}
      onClick={() => watch?.(jump)}
    >
      <FilmStill film={{ id: jump.id }} at={jump.at} follows>
        {time}
      </FilmStill>
    </button>
  );
}

const Closest = ({ children }: { children: React.ReactNode }) => (
  <>
    <h2>Closest</h2>
    {children}
  </>
);

function SessionList({
  rows,
  openSession,
}: {
  rows: SessionRow[];
  openSession: (index: number) => void;
}) {
  return (
    <Rows label="Sessions">
      {rows.map(({ i, title, line, minutes, session }) => {
        const first = drillsOf(session.drills, session.setup)[0];
        return (
          <Row
            key={i}
            item={`session-${i}`}
            back={`session-${i}`}
            still={first && <DrillStill drill={first.x} />}
            name={title}
            fact={`${minutes} min, ${line}`}
            onOpen={() => openSession(i)}
          />
        );
      })}
    </Rows>
  );
}

function Skills(props: View) {
  const { goalie, skills: f, setSkills, tabs, actions, editor } = props;
  const patch = (next: Selection) => setSkills({ ...f, ...next });
  const rows = skillRows(f, goalie);
  const narrow = [f.level, f.intensity, f.duration].filter(Boolean).length;
  const looking = !!f.query?.trim() || narrow > 0;
  const lead = skillRows({}, goalie)[0];
  const done = new Set(
    editor.staff ? [] : editor.state.log.flatMap((entry) => entry.drills),
  );
  const skated = (row: SkillRow) =>
    row.drills.filter(({ i }) => done.has(i)).length;
  const next = lead?.drills.find(({ i }) => !done.has(i)) ?? lead?.drills[0];
  return (
    <>
      <Top title={props.title} tabs={tabs}>
        {lead && next && (
          <div className="hone-library__first">
            <Strip drills={lead.drills} open={actions.open} />
            <Poster
              as="p"
              lede={
                skated(lead)
                  ? `${skated(lead)} of ${lead.drills.length} drills`
                  : plural(lead.drills.length, "drill")
              }
              lines={posterLines(lead.title)}
            />
            <div className="hone-library__duo">
              <Button
                variant="primary"
                size="big"
                onClick={() => actions.open(next)}
              >
                <Timer aria-hidden />
                {skated(lead) ? "Next drill" : "First drill"}
              </Button>
              <Button size="big" onClick={() => props.openSkill(lead.id)}>
                See drills
              </Button>
            </div>
          </div>
        )}
      </Top>
      <Find
        find={{
          item: "skill",
          total: rows.length,
          query: f.query ?? "",
          setQuery: (query) => patch({ query }),
          sort: f.sort,
          setSort: (sort) => patch({ sort }),
          picks: [
            {
              label: "Difficulty",
              options: levels,
              value: f.level,
              set: (level) => patch({ level }),
            },
            {
              label: "Intensity",
              options: effortLabels,
              value: f.intensity,
              set: (intensity) => patch({ intensity }),
            },
            {
              label: "Length",
              options: lengths,
              value: f.duration,
              set: (duration) => patch({ duration }),
            },
          ],
          narrow,
          clear: (query) => setSkills({ sort: f.sort, role: f.role, query }),
        }}
        closest={
          <Closest>
            <SkillList
              rows={nearest(
                f,
                { sort: f.sort, role: f.role },
                ["level", "intensity", "duration"],
                (next) => skillRows(next, goalie),
                (row) => row.id,
              )}
              skated={skated}
              openSkill={props.openSkill}
            />
          </Closest>
        }
        chips={
          <>
            <GoalieChip {...props} />
            {levels.slice(1).map((level) => (
              <Toggle
                key={level}
                pressed={f.level === level}
                onPressedChange={(on) =>
                  patch({ level: on ? level : undefined })
                }
              >
                {level}
              </Toggle>
            ))}
          </>
        }
      >
        <SkillList
          rows={rows.filter((row) => looking || row.id !== lead?.id)}
          skated={skated}
          openSkill={props.openSkill}
        />
      </Find>
    </>
  );
}

function SkillList({
  rows,
  skated,
  openSkill,
}: {
  rows: SkillRow[];
  skated: (row: SkillRow) => number;
  openSkill: (id: string) => void;
}) {
  return (
    <ul className="hone-library__rows" aria-label="Skills">
      {rows.map((row) => (
        <li key={row.id} className="hone-library__drl">
          <button
            type="button"
            className="hone-library__row"
            data-return={`skill-${row.id}`}
            onClick={() => openSkill(row.id)}
          >
            {row.drills[0] && <Cut drill={row.drills[0].x} />}
            <span className="hone-library__name">
              <b>{row.title}</b>
              <small>{row.skill.cue}</small>
            </span>
            <em>
              {skated(row)
                ? `${skated(row)} of ${row.drills.length}`
                : plural(row.drills.length, "drill")}
            </em>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Drills(props: View) {
  const { goalie, drills: f, setDrills, actions, editor, tabs } = props;
  const { plan } = actions;
  const patch = (next: Partial<Filters>) => setDrills({ ...f, ...next });
  const rows = search({ ...f, goalie }, plan, editor.state.favorites);
  const pick = (
    label: string,
    key: "category" | "size" | "space" | "intensity" | "level",
    options: readonly string[],
  ): Pick => ({
    label,
    options,
    value: f[key],
    set: (value) => patch({ [key]: value ?? allDrills[key] }),
  });
  const picks = [
    pick("Category", "category", drillCategories[goalie ? "goalie" : "skater"]),
    pick("Group", "size", sizes),
    pick("Space", "space", spaces),
    pick("Intensity", "intensity", effortLabels),
    pick("Difficulty", "level", levels),
  ];
  const collected = f.collection !== allDrills.collection;
  const narrow =
    (["category", "size", "space", "intensity", "level"] as const).filter(
      (key) => f[key] && f[key] !== allDrills[key],
    ).length + Number(collected);
  const looking = !!f.query.trim() || narrow > 0;
  const lead = looking ? undefined : rows[0];
  return (
    <>
      <Top title={props.title} tabs={tabs}>
        {lead && (
          <div className="hone-library__first">
            <Strip drills={[lead]} open={actions.open} />
            <Poster
              as="p"
              lede={lead.x.skill}
              lines={posterLines(lead.x.title)}
              cap={lead.x.title.length < 15 ? 0.25 : 0.2}
            />
            <Start
              drill={lead.x}
              disabled={actions.busy}
              onStart={() =>
                props.start({
                  people: lead.x.selectedCount,
                  goalie: lead.x.selectedGoalie,
                  drills: [lead.i],
                  participants: [],
                })
              }
            />
            <div className="hone-library__duo">
              <Button
                disabled={actions.busy || !!actions.full?.(lead.i)}
                aria-pressed={plan.drills.includes(lead.i)}
                onClick={() => actions.toggle(lead)}
              >
                {plan.drills.includes(lead.i) ? (
                  <Check aria-hidden />
                ) : (
                  <Plus aria-hidden />
                )}
                In my plan
              </Button>
              <Button onClick={() => actions.open(lead)}>{STEPS}</Button>
            </div>
          </div>
        )}
      </Top>
      <Find
        find={{
          item: "drill",
          total: rows.length,
          query: f.query,
          setQuery: (query) => patch({ query }),
          sort: f.sort,
          setSort: (sort) => patch({ sort }),
          picks,
          narrow,
          clear: (query = "") =>
            setDrills({ ...allDrills, sort: f.sort, query }),
        }}
        none={
          f.collection === "Saved" && !editor.state.favorites.length
            ? "No saved drills"
            : f.collection === "In plan" && !plan.drills.length
              ? "No drills in your plan"
              : undefined
        }
        chips={
          <>
            <GoalieChip {...props} />
            <Toggle
              pressed={f.category === "Basics"}
              onPressedChange={(on) =>
                patch({ category: on ? "Basics" : allDrills.category })
              }
            >
              Basics
            </Toggle>
            {["Saved", "In plan"].map((name) => (
              <Toggle
                key={name}
                pressed={f.collection === name}
                onPressedChange={(on) =>
                  patch({ collection: on ? name : allDrills.collection })
                }
              >
                {name}
              </Toggle>
            ))}
          </>
        }
        closest={
          <Closest>
            <DrillList
              rows={nearest(
                f,
                { ...allDrills, sort: f.sort },
                ["category", "size", "space", "intensity", "level"],
                (next) =>
                  search({ ...next, goalie }, plan, editor.state.favorites),
                (row) => row.i,
              )}
              actions={actions}
            />
          </Closest>
        }
      >
        <DrillList
          rows={rows.filter((row) => row.i !== lead?.i)}
          actions={actions}
        />
      </Find>
    </>
  );
}

function DrillList({
  rows,
  actions,
}: {
  rows: DrillChoice[];
  actions: PlanActions;
}) {
  const [pressed, press] = useState<number>();
  return (
    <Rows label="Drills" action>
      {rows.map((choice) => {
        const { i, x } = choice;
        // Fewer places in the drill than people in the group.
        const wait =
          !x.parallel &&
          x.roles.length + Number(x.selectedGoalie) < x.selectedCount;
        const more = [
          levels[ratingFor(x).difficulty],
          x.selectedGoalie && goaliePace(i)?.toLowerCase(),
          wait &&
            (x.selectedGoalie && !x.roles.length
              ? groupWord(1, true)
              : "Take turns"),
        ].filter(Boolean);
        return (
          <Row
            key={i}
            item={`drill-${i}`}
            back={`drill-${i}`}
            still={<DrillStill drill={x} />}
            name={x.title}
            fact={
              <>
                {x.minutes} min, {x.skill}
                <br />
                {more.join(", ")}
              </>
            }
            onOpen={() => actions.open(choice)}
            action={
              <AddDrill
                name={x.title}
                on={actions.plan.drills.includes(i)}
                going={actions.busy && pressed === i}
                disabled={actions.busy || !!actions.full?.(i)}
                press={() => {
                  press(i);
                  actions.toggle(choice);
                }}
              />
            }
          />
        );
      })}
    </Rows>
  );
}
