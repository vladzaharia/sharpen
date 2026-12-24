import {
  Check,
  ClipboardList,
  Gauge,
  Plus,
  Route,
  Star,
  Timer,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  Disclosure,
  Switch,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import type { Scene } from "../../../src/training/motion";
import {
  activity,
  effortLabels,
  levels,
  ratingFor,
} from "../../../src/training/practice";
import { goaliePace, validSetup } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import css from "./drill-page.css?url";
import { DrillReel, DrillRuler } from "./film";
import { Lesson, References, stopPlayback, VideoShortcut } from "./lesson";
import { rinkCue, useJerseys } from "./lesson/jersey";
import { Legend } from "./lesson/lesson";
import { phaseAt, usePlayback } from "./lesson/playback";
import { useSide } from "./library-side";
import { GROUPS } from "./library-words";
import type {
  DrillChoice,
  Editor,
  PlanActions,
  Skate,
} from "./practice/session";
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
};
type Way = "show" | "avoid";

/** One drill: the ice, its moments, and everything to skate it. */
export function DrillPage(props: Props) {
  const { x } = props.choice;
  useTop("accent");
  // Another drill or another group is another film: it starts from the top.
  return (
    <article className="hone-drill-page">
      <Styles href={css} />
      <PageBack onBack={props.back} disabled={props.actions.busy} />
      <Film key={`${x.idKey}-${x.selectedCount}`} {...props} />
      {useSide() ? (
        <Touches of={`${x.idKey}-${x.selectedCount}`} title={x.title}>
          <DrillNotes {...props.choice} />
        </Touches>
      ) : (
        <DrillNotes {...props.choice} />
      )}
    </article>
  );
}

function Film({ choice, select, actions, editor, viewPlan, start }: Props) {
  const { i, x } = choice;
  const { selectedCount: people, selectedGoalie: goalie } = x;
  const { busy, plan } = actions;
  const [way, turn] = useState<Way>("show");
  const [slow, setSlow] = useState(false);
  const [path, setPath] = useState(true);
  const scene = x.pair[way];
  const playback = usePlayback(scene, slow);
  const inPlan = plan.drills.includes(i);
  const saved = editor.state.favorites.includes(i);
  const sizes = [1, 2, 3].filter((n) => validSetup(i, n, goalie));
  const swapped = [1, 2, 3].filter((n) => validSetup(i, n, !goalie));
  const choose = (n: number, net: boolean) => {
    stopPlayback();
    select({ i, x: activity(i, n, net) });
  };
  return (
    <Band
      paint="accent"
      className="hone-drill-page__top"
      sign={<Route size={24} />}
      name={x.title}
      heading="h1"
      action={
        <Climb as="span">
          <b className="hone-drill-page__fact">
            {x.minutes} min, {x.players}
          </b>
        </Climb>
      }
    >
      <div className="hone-drill-page__rink">
        <DrillReel scene={scene} playback={playback} path={path} bleed plays />
      </div>
      <DrillRuler
        scene={scene}
        playback={playback}
        label={`${x.title}, time`}
        bleed
      />
      <Legend scene={scene} />
      <div className="hone-drill-page__act">
        <h2 className="hone-drill-page__point">{scene.title}</h2>
        <Beats scene={scene} playback={playback} />
        <div className="hone-drill-page__stand">
          <Button
            variant="primary"
            size="big"
            wide
            disabled={busy}
            onClick={() =>
              start({ people, goalie, drills: [i], participants: [] })
            }
          >
            <Timer aria-hidden />
            {editor.staff ? "Time drill" : "Start drill"}
          </Button>
          <Slab
            label="Which way"
            options={[
              { value: "show", label: "Do this" },
              { value: "avoid", label: "Not this" },
            ]}
            value={way}
            onChange={(next: Way) => {
              stopPlayback();
              playback.seek(0);
              turn(next);
            }}
          />
          <Actions>
            <Action
              sign={inPlan ? <Check /> : <Plus />}
              disabled={busy}
              onClick={() => actions.toggle(choice)}
            >
              {inPlan ? "In plan" : "Add to plan"}
            </Action>
            <Action
              sign={<Gauge />}
              aria-pressed={slow}
              onClick={() => setSlow(!slow)}
            >
              Half speed
            </Action>
            <Action
              sign={<Star fill={saved ? "currentColor" : "none"} />}
              disabled={busy}
              onClick={() =>
                editor.send({ op: "favorite", drill: i, save: !saved })
              }
            >
              {saved ? "Saved" : "Save"}
            </Action>
            <Action sign={<ClipboardList />} disabled={busy} onClick={viewPlan}>
              View plan
            </Action>
          </Actions>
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
          <Switch
            label="Show full path"
            checked={path}
            onCheckedChange={setPath}
          />
        </div>
      </div>
    </Band>
  );
}

/** The three moments; the one on the ice is lit, and pressing one goes there. */
function Beats({
  scene,
  playback,
}: {
  scene: Scene;
  playback: ReturnType<typeof usePlayback>;
}) {
  const now = phaseAt(scene, playback.time);
  const kit = useJerseys();
  return (
    <ol className="hone-drill-page__beats">
      {scene.beats.map((beat, at) => (
        <li key={beat} data-lit={at === now || undefined}>
          <button
            type="button"
            aria-current={at === now ? "step" : undefined}
            onClick={() => {
              stopPlayback();
              playback.seek([0, scene.decision, 100][at] ?? 0);
            }}
          >
            {rinkCue(beat, scene, kit)}
          </button>
        </li>
      ))}
    </ol>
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
  /** Puts the plan back in the pane. */
  plan: () => void;
}) {
  const { i, x } = choice;
  const scene = x.pair.show;
  const playback = usePlayback(scene, false);
  const inPlan = actions.plan.drills.includes(i);
  return (
    <div className="hone-drill-page__peek">
      <Styles href={css} />
      <Button variant="quiet" onClick={plan}>
        <ClipboardList aria-hidden />
        {editor.staff ? "Group plan" : "My plan"}
      </Button>
      <h2>{x.title}</h2>
      <DrillReel scene={scene} playback={playback} path plays />
      <Legend scene={scene} />
      <Beats scene={scene} playback={playback} />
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
          <Timer aria-hidden />
          {editor.staff ? "Time drill" : "Start drill"}
        </Button>
        <Button disabled={actions.busy} onClick={() => actions.toggle(choice)}>
          {inPlan ? <Check aria-hidden /> : <Plus aria-hidden />}
          {inPlan ? "In plan" : "Add to plan"}
        </Button>
      </div>
      <DrillNotes {...choice} />
    </div>
  );
}

/** Everything written about a drill. */
export function DrillNotes({ i, x }: DrillChoice) {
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
      <section>
        <h2>{x.skill}</h2>
        <p>{say(x.fix)}</p>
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
        <ol className="hone-drill-page__steps">
          {x.steps.map((step) => (
            <li key={step}>{say(step)}</li>
          ))}
        </ol>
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
            <h3>{whole.title}</h3>
            <Lesson pair={whole.pair} />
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
