import { Check, Layers, ListChecks, Play, Plus } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Action, Actions, Button, Poster } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { START_SESSION, STEPS } from "../../../../src/copy";
import type {
  Learning,
  LearningJump,
} from "../../../../src/team/coaching/learning-types";
import { filmClock } from "../../../../src/team/film-facts";
import type { Activity } from "../../../../src/training/practice";
import { PageBack } from "../../../shell/back";
import { Styles } from "../../../shell/styles";
import { plural } from "../../../team/format";
import { DrillPreview } from "../drill-band";
import { DrillStill, FilmStill } from "../film";
import { rinkCue, useJerseys } from "../lesson/jersey";
import { DrillFind, SessionFind, SkillFind, skatedOf, TABS } from "../library";
import css from "../library.css?url";
import { LogPage } from "../library-log";
import {
  type FilmNote,
  filmNote,
  iceLine,
  type NextIce,
  nextSession,
} from "../library-next";
import { AddDrill, Strip } from "../library-strip";
import {
  drillsOf,
  groupWord,
  posterLines,
  type SessionFilters,
  type SessionRow,
  sessionRows,
} from "../library-words";
import { PlusMark } from "../mark";
import { HeavyName } from "../on-ice";
import { Head } from "../one/head";
import { Row, Rows } from "../one/row";
import { Start } from "../one/start";
import type { Selection, TrainingPage } from "../practice/catalog";
import { allDrills, type Filters, search } from "../practice/library";
import type {
  DrillChoice,
  Editor,
  PlanActions,
  Skate,
} from "../practice/session";
import { SaveAction } from "../save-action";
import { type Player, SkillList, StepLead } from "./skills";

type Props = {
  tab: TrainingPage;
  side: ReactNode;
  /** The plan's bar, where no pane stands beside the page. */
  foot: ReactNode;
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
  /** Whose skill plan it is. */
  player?: Player;
};

/** The library of ice time: sessions, skills, drills and what was skated. */
export function OnIce(props: Props) {
  const { tab, title, editor, actions, back, browse } = props;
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
          one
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
type View = Props & { tabs: ReactNode };

/** All four lists stand under the menu's own word, the tabs along its whole
 * length. */
function Top({
  title,
  tabs,
  plus,
  children,
}: {
  title: string;
  tabs: ReactNode;
  /** What leads is what to do next, by Hone+. */
  plus?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="shell-place hone-library__place">
      <Head
        id="onice"
        title={title}
        name={<HeavyName name={title} />}
        tone={plus ? "todo" : "training"}
        sign={plus ? undefined : <Layers />}
        bar={tabs}
      >
        {children}
      </Head>
    </div>
  );
}

function Sessions(props: View) {
  const { goalie, actions, tabs } = props;
  const { busy } = actions;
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
      <SessionFind {...props} lead={lead?.i} List={SessionList} />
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

function SessionList({
  rows,
  openSession,
}: {
  rows: SessionRow[];
  openSession: (index: number) => void;
}) {
  return (
    <Rows label="Sessions">
      {rows.map(({ i, title, minutes, session: { drills, setup } }) => {
        const first = drillsOf(drills, setup)[0];
        return (
          <Row
            key={i}
            item={`session-${i}`}
            back={`session-${i}`}
            still={first && <DrillStill drill={first.x} />}
            name={title}
            fact={`${minutes} min, ${groupWord(setup.people, setup.goalie).toLowerCase()}`}
            onOpen={() => openSession(i)}
          />
        );
      })}
    </Rows>
  );
}

/** A player's own steps lead here. A group has none: its skills begin at once. */
function Skills(props: View) {
  const { tabs, editor, player } = props;
  const { skated } = skatedOf(editor);
  const all = <SkillFind {...props} skated={skated} List={SkillList} />;
  if (!player)
    return (
      <>
        <Top title={props.title} tabs={tabs} />
        {all}
      </>
    );
  return (
    <StepLead player={player} start={props.start}>
      {(lead, streams) => (
        <>
          <Top title={props.title} tabs={tabs} plus>
            {lead}
          </Top>
          {streams}
          {all}
        </>
      )}
    </StepLead>
  );
}

/** The drill that leads, playing, with its time under it. */
function Clip({ drill }: { drill: Activity }) {
  return (
    <div className="hone-library__clip">
      <DrillPreview drill={drill} />
    </div>
  );
}

function Drills(props: View) {
  const { goalie, actions, editor, tabs } = props;
  const { plan } = actions;
  const lead = search(
    { ...allDrills, goalie },
    plan,
    editor.state.favorites,
  )[0];
  const kit = useJerseys();
  const planned = !!lead && plan.drills.includes(lead.i);
  const saved = !!lead && editor.state.favorites.includes(lead.i);
  return (
    <>
      <Top title={props.title} tabs={tabs}>
        {lead && (
          <div className="hone-library__first">
            <Clip key={lead.x.idKey} drill={lead.x} />
            <Poster as="p" lines={posterLines(lead.x.title)} cap={0.2} />
            <p className="hone-library__cue">
              {rinkCue(lead.x.pair.show.title, lead.x.pair.show, kit)}
            </p>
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
            <Actions className="hone-library__acts">
              <Action
                sign={planned ? <Check /> : <Plus />}
                disabled={actions.busy || !!actions.full?.(lead.i)}
                onClick={() => actions.toggle(lead)}
              >
                {planned ? "In plan" : "Add to plan"}
              </Action>
              <SaveAction
                saved={saved}
                disabled={actions.busy}
                onClick={() =>
                  editor.send({ op: "favorite", drill: lead.i, save: !saved })
                }
              />
              <Action
                sign={<ListChecks />}
                disabled={actions.busy}
                onClick={() => actions.open(lead)}
              >
                {STEPS}
              </Action>
            </Actions>
          </div>
        )}
      </Top>
      <DrillFind {...props} lead={lead?.i} List={DrillList} />
    </>
  );
}

/** Who a drill needs: "2 skaters", "goalie and 1 skater". */
function crew({ selectedCount, selectedGoalie }: Activity) {
  const skaters = selectedCount - Number(selectedGoalie);
  return [selectedGoalie && "goalie", skaters > 0 && plural(skaters, "skater")]
    .filter(Boolean)
    .join(" and ");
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
        return (
          <Row
            key={i}
            item={`drill-${i}`}
            back={`drill-${i}`}
            still={<DrillStill drill={x} />}
            name={x.title}
            fact={`${x.minutes} min, ${crew(x)}${wait ? ", take turns" : ""}`}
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
