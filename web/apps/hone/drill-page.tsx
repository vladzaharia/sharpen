import { Check, Gauge, Layers, ListChecks, Plus, Route, X } from "lucide-react";
import { useContext, useState } from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  Disclosure,
  Steps,
  Switch,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  activity,
  effortLabels,
  levels,
  ratingFor,
} from "../../../src/training/practice";
import { goaliePace, validSetup } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { PaneContext } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { DrillFilm, StartWords, useDrillFilm } from "./drill-band";
import css from "./drill-page.css?url";
import { DrillWhy } from "./drill-why";
import { drillFact } from "./hub/drill";
import { References, stopPlayback, VideoShortcut } from "./lesson";
import { rinkCue, useJerseys } from "./lesson/jersey";
import { useSide } from "./library-side";
import { GROUPS } from "./library-words";
import { HeavyName } from "./on-ice";
import { Head } from "./one/head";
import { Start } from "./one/start";
import type {
  DrillChoice,
  Editor,
  PlanActions,
  Skate,
} from "./practice/session";
import { SaveAction } from "./save-action";
import { ToWatch } from "./watch";
import { iceOffer, iceSession } from "./watch-plan";

type Props = {
  choice: DrillChoice;
  select: (choice: DrillChoice) => void;
  actions: PlanActions;
  editor: Editor;
  back: () => void;
  viewPlan: () => void;
  start: (skate: Skate) => void;
  /** With Hone+ it has the form of its place. */
  plus?: boolean;
};

/** One drill: the ice, its moments, and everything to skate it. */
export function DrillPage(props: Props) {
  const { x } = props.choice;
  const frame = useContext(PaneContext);
  const notes = <DrillNotes {...props.choice} led={props.plus} />;
  const Top = props.plus ? Led : Film;
  // Another drill or another group is another film: it starts from the top.
  return (
    <article className="hone-drill-page">
      <Styles href={css} />
      <PageBack onBack={props.back} disabled={props.actions.busy} />
      <Top key={`${x.idKey}-${x.selectedCount}`} {...props} />
      {frame ? (
        <Touches below of={`${x.idKey}-${x.selectedCount}`} title={x.title}>
          {notes}
        </Touches>
      ) : (
        notes
      )}
    </article>
  );
}

/** What one can do with a drill, the same on both forms of its page. */
function useTools({ choice, select, actions, editor }: Props) {
  const { i, x } = choice;
  const { selectedCount: people, selectedGoalie: goalie } = x;
  const { busy } = actions;
  const inPlan = actions.plan.drills.includes(i);
  const saved = editor.state.favorites.includes(i);
  const sizes = [1, 2, 3].filter((n) => validSetup(i, n, goalie));
  const swapped = [1, 2, 3].filter((n) => validSetup(i, n, !goalie));
  const choose = (n: number, net: boolean) => {
    stopPlayback();
    select({ i, x: activity(i, n, net) });
  };
  return {
    add: (
      <Action
        sign={inPlan ? <Check /> : <Plus />}
        disabled={busy || !!actions.full?.(i)}
        onClick={() => actions.toggle(choice)}
      >
        {inPlan ? "In plan" : "Add to plan"}
      </Action>
    ),
    save: (
      <SaveAction
        saved={saved}
        disabled={busy}
        onClick={() => editor.send({ op: "favorite", drill: i, save: !saved })}
      />
    ),
    setup: (
      <>
        {sizes.length > 1 && (
          <Slab
            label="Skaters"
            options={sizes.map((n) => ({
              value: String(n),
              label: GROUPS[n] ?? String(n),
            }))}
            value={String(people)}
            onChange={(next: string) => choose(Number(next), goalie)}
          />
        )}
        {swapped.length > 0 && (
          <Switch
            label="Goalie in net"
            checked={goalie}
            onCheckedChange={(net) =>
              choose(
                swapped.includes(people) ? people : (swapped[0] ?? people),
                net,
              )
            }
          />
        )}
      </>
    ),
  };
}

const HalfSpeed = ({ film }: { film: ReturnType<typeof useDrillFilm> }) => (
  <Action
    sign={<Gauge />}
    aria-pressed={film.slow}
    onClick={() => film.setSlow(!film.slow)}
  >
    Half speed
  </Action>
);

/** With Hone+: its cue is the large word, Start drill stands first. */
function Led(props: Props) {
  const { choice, actions, viewPlan, start } = props;
  const { i, x } = choice;
  const film = useDrillFilm(x.pair);
  const kit = useJerseys();
  const { add, save, setup } = useTools(props);
  return (
    <div className="hone-drill-page__top">
      <Head
        id="hone.drill"
        title={x.title}
        name={<HeavyName name={x.title} />}
        tone={film.wrong ? "mistake" : "training"}
        sign={<Layers />}
        end={<span className="hone-drill-page__fact">{drillFact(x)}</span>}
      >
        <DrillFilm
          film={film}
          name={x.title}
          bleed
          lead={rinkCue(x.fix, x.pair.show, kit)}
          start={
            <>
              <div className="hone-drill-page__start">
                <Start
                  drill={x}
                  disabled={actions.busy}
                  onStart={() =>
                    start({
                      people: x.selectedCount,
                      goalie: x.selectedGoalie,
                      drills: [i],
                      participants: [],
                    })
                  }
                />
              </div>
              <Actions className="hone-drill-page__tools">
                {add}
                {save}
                <HalfSpeed film={film} />
                <Action
                  sign={<Route />}
                  aria-pressed={film.path}
                  onClick={() => film.setPath(!film.path)}
                >
                  Full path
                </Action>
              </Actions>
            </>
          }
        >
          <div className="hone-drill-page__setup">
            {setup}
            <Button wide disabled={actions.busy} onClick={viewPlan}>
              <ListChecks aria-hidden /> View plan
            </Button>
          </div>
        </DrillFilm>
      </Head>
    </div>
  );
}

function Film(props: Props) {
  const { choice, actions, viewPlan, start } = props;
  const { i, x } = choice;
  const { selectedCount: people, selectedGoalie: goalie } = x;
  const { busy } = actions;
  const { add, save, setup } = useTools(props);
  const film = useDrillFilm(x.pair);
  const paint = film.wrong ? "danger" : "accent";
  useTop(paint);
  return (
    <Band
      paint={paint}
      className="hone-drill-page__top"
      sign={<Route size={24} />}
      name="Drill"
      action={
        <Climb as="span">
          <b className="hone-drill-page__fact">{x.players}</b>
        </Climb>
      }
    >
      <DrillFilm
        film={film}
        name={x.title}
        bleed
        titled="h1"
        start={
          <div className="hone-drill-page__start">
            <Button
              variant="primary"
              size="big"
              wide
              disabled={busy}
              onClick={() =>
                start({ people, goalie, drills: [i], participants: [] })
              }
            >
              <StartWords minutes={x.minutes} />
            </Button>
          </div>
        }
      >
        <Actions className="hone-drill-page__tools">
          {add}
          {save}
          <HalfSpeed film={film} />
          <Action sign={<ListChecks />} disabled={busy} onClick={viewPlan}>
            View plan
          </Action>
        </Actions>
        <div className="hone-drill-page__setup">
          {setup}
          <Switch
            label="Show full path"
            checked={film.path}
            onCheckedChange={film.setPath}
          />
        </div>
      </DrillFilm>
    </Band>
  );
}

/** A drill playing beside its session, where the frame has a pane for it. */
export function DrillPeek({
  choice,
  actions,
  editor,
  start,
  plan,
}: Pick<Props, "choice" | "actions" | "editor" | "start"> & {
  /** Puts the plan back in the pane or returns to the session. */
  plan: () => void;
}) {
  const { i, x } = choice;
  const film = useDrillFilm(x.pair);
  const beside = useSide();
  const inPlan = actions.plan.drills.includes(i);
  return (
    <div className="hone-drill-page__peek">
      <Styles href={css} />
      <Button variant="quiet" onClick={plan}>
        {beside ? <ListChecks aria-hidden /> : <X aria-hidden />}
        {beside ? (editor.staff ? "Group plan" : "My plan") : "Close drill"}
      </Button>
      <DrillFilm film={film} name={x.title} titled="h2" />
      <div className="hone-drill-page__links">
        <Button
          variant="primary"
          disabled={actions.busy}
          onClick={() =>
            start({
              people: x.selectedCount,
              goalie: x.selectedGoalie,
              drills: [i],
              participants: [],
            })
          }
        >
          <StartWords minutes={x.minutes} />
        </Button>
        <Button
          disabled={actions.busy || !!actions.full?.(i)}
          onClick={() => actions.toggle(choice)}
        >
          {inPlan ? <Check aria-hidden /> : <Plus aria-hidden />}
          {inPlan ? "In plan" : "Add to plan"}
        </Button>
      </div>
      <DrillNotes {...choice} />
    </div>
  );
}

/** The play a smaller group's drill is taken from. */
function WholePlay({ x }: Pick<DrillChoice, "x">) {
  const film = useDrillFilm(x.pair);
  return <DrillFilm film={film} name={x.title} titled="h3" />;
}

/** Everything written about a drill. */
export function DrillNotes({
  i,
  x,
  led,
}: DrillChoice & {
  /** The page has said its first words. */
  led?: boolean;
}) {
  const { difficulty, intensity } = ratingFor(x);
  const { selectedCount: people, selectedGoalie: goalie } = x;
  const [compare, setCompare] = useState(false);

  const whole = compare ? activity(i, people, goalie, true) : undefined;
  const kit = useJerseys();
  const say = (text: string) => rinkCue(text, x.pair.show, kit);
  const sayWhole = (text: string) =>
    whole ? rinkCue(text, whole.pair.show, kit) : text;
  return (
    <div className="hone-drill-page__more">
      <DrillWhy i={i} />
      <section>
        <h2>{x.skill}</h2>
        {!led && <p>{say(x.fix)}</p>}
        <ul className="hone-drill-page__facts">
          <li>{levels[difficulty]}</li>
          <li>{effortLabels[intensity]} intensity</li>
          {goalie && <li>{goaliePace(i)}</li>}
        </ul>
      </section>
      <section>
        <h2>Setup</h2>
        <p>
          <b>{say(x.gear)}</b>
        </p>
        <p>{say(x.setup)}</p>
        <p>
          <b>{x.space[0]}</b>
        </p>
        <p>{say(x.space[1])}</p>
        {x.rotation && <p>{say(x.rotation)}</p>}
      </section>
      <section>
        <h2>Steps</h2>
        <Steps label="Steps" items={x.steps.map(say)} current={-1} />
        <h3>Target</h3>
        <p>{say(x.target)}</p>
      </section>
      <section>
        <Disclosure summary="Coaching notes">
          <p>{say(x.why)}</p>
          {x.progression && (
            <>
              <h3>Next challenge</h3>
              <p>{say(x.progression)}</p>
            </>
          )}
        </Disclosure>
        <Disclosure summary="Videos and guides">
          <References i={i} x={x} />
        </Disclosure>
        <div className="hone-drill-page__links">
          <VideoShortcut i={i} x={x} />
          <ToWatch
            create={(self) =>
              iceOffer(iceSession(x.title, [i], people, goalie), self)
            }
          />
          {x.idKey !== `d${i}` && (
            <Button
              aria-expanded={compare}
              onClick={() => {
                stopPlayback();
                setCompare(!compare);
              }}
            >
              {compare ? "Back to drill" : "Compare the full play"}
            </Button>
          )}
        </div>
        {whole && (
          <div className="hone-drill-page__whole">
            <WholePlay x={whole} />
            <p>
              <b>
                {whole.players}, {whole.skill}
              </b>
            </p>
            <p>{sayWhole(whole.fix)}</p>
            <p>{sayWhole(whole.why)}</p>
            {whole.progression && <p>{sayWhole(whole.progression)}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
