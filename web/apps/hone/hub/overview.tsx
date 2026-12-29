import { Clapperboard, Dumbbell, ListChecks, Route } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Button, Poster } from "../../../../packages/ui/src";
import { move } from "../../../../packages/ui/src/motion";
import {
  DRILLS,
  EVERY_STEP_DONE,
  GROUP_PLAN,
  NEXT_STEP,
  SKILL_PLAN,
} from "../../../../src/copy";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { stepKey } from "../../../../src/team/coaching/rating-types";
import { topics } from "../../../../src/team/coaching/topics";
import { exercise } from "../../../../src/training/away/session";
import type { Activity } from "../../../../src/training/practice";
import { useSignal } from "../../../offline/signal";
import { when } from "../data";
import { DrillPreview } from "../drill-band";
import { FilmStyles } from "../film/styles";
import type { HomeProps } from "../hub";
import { useStep } from "../learn/step";
import { iceStyle } from "../lesson/ice";
import { DrillJerseys, rinkCue, useJerseys } from "../lesson/jersey";
import { Head } from "../one/head";
import { Rail } from "../one/marks";
import { Start } from "../one/start";
import { Rated } from "../rated";
import { broken } from "../replay/answer";
import { useOrigin } from "../return";
import { nextUp } from "../river/moves";
import { choices, setupCode } from "../training-choice";
import { drillFact, startNow } from "./drill";
import { News } from "./news";
import { startedWorkout } from "./news-model";
import css from "./overview.css?url";
import { NEXT_PRACTICE, OVERVIEW } from "./overview-waiting";

/** What to do next stands large, what is new beside it. */
export function Overview(props: HomeProps) {
  return (
    <div
      ref={useOrigin(props.origin)}
      className="hone-home hone-overview"
      style={iceStyle}
      tabIndex={-1}
    >
      <FilmStyles href={css} />
      <div className="hone-overview__field">
        {props.staff ? (
          <Practice {...props} />
        ) : (
          <DrillJerseys.Provider
            value={{ self: props.data.practice.self?.number, you: true }}
          >
            <Step {...props} />
          </DrillJerseys.Provider>
        )}
      </div>
      <News {...props} />
    </div>
  );
}

/** The drill in the frame of a clip, with its words under it. */
function Field({
  drill,
  lines,
  children,
}: {
  drill: Activity;
  lines: string[];
  children: ReactNode;
}) {
  return (
    <>
      <div className="hone-overview__reel">
        <DrillPreview key={drill.title} drill={drill} />
      </div>
      <Poster lines={lines} as="h2" />
      {children}
    </>
  );
}

/** One fact and one way on, where there is nothing to practice. */
function Nothing({
  says,
  label,
  onPress,
}: {
  says: string;
  label: string;
  onPress(): void;
}) {
  return (
    <div className="hone-overview__none">
      <Poster lines={broken(says)} as="h2" />
      <Button variant="ink" size="big" onClick={onPress}>
        {label}
      </Button>
    </div>
  );
}

/** A workout left in the middle goes before the plan: it stands where the steps are counted. */
function Underway({ data, go, busy }: HomeProps) {
  return (
    <Button
      wide
      className="hone-overview__underway"
      disabled={busy}
      onClick={() => go("away", "active")}
    >
      <Dumbbell aria-hidden /> <span>Resume workout</span>{" "}
      <small>{startedWorkout(data)}</small>
    </Button>
  );
}

function Step(props: HomeProps) {
  const { data, go, busy } = props;
  const online = useSignal().on;
  const { steps, kept, finish, leave, id, card } = useStep(
    props,
    trainingPosition(data, false),
  );
  const body = useRef<HTMLDivElement>(null);
  const was = useRef(id);
  // The next one comes in from the side it lies on.
  useLayoutEffect(() => {
    if (was.current === id) return;
    was.current = id;
    if (body.current)
      move(
        body.current,
        { translate: "0px", opacity: 1 },
        { from: { translate: "48px 0px", opacity: 0 }, spring: "settle" },
      );
  }, [id]);
  const head = { id: "hone-hub", title: OVERVIEW, name: NEXT_STEP } as const;
  const underway = startedWorkout(data) && <Underway {...props} />;
  if (!id || !card)
    return (
      <Head {...head} tone="todo" bar={underway}>
        {id ? (
          <Nothing
            says="No drills yet"
            label={DRILLS}
            onPress={() => go("library")}
          />
        ) : (
          <Nothing
            says={EVERY_STEP_DONE}
            label={SKILL_PLAN}
            onPress={() => go("development")}
          />
        )}
      </Head>
    );
  const { step, x, drill, detail, exercise: away } = card;
  const stream = steps.find(id)?.stream;
  const stops = stream?.steps.map((s) => ({
    id: s.step.id,
    name: s.step.name,
    done: s.state === "done",
  }));
  const next = kept ? nextUp(steps, kept) : [];
  const off = busy || !online;
  const onward = (to: string) => async () => {
    if (await steps.pick(to)) leave();
  };
  return (
    <Head
      {...head}
      tone="todo"
      end={drillFact(x)}
      bar={
        underway ||
        (stops && (
          <Rail
            steps={stops}
            at={stops.findIndex((s) => s.id === id)}
            name={stream?.name}
            onOpen={() => go("development")}
          />
        ))
      }
    >
      <div ref={body} className="hone-overview__body">
        <Field drill={x} lines={broken(step.name)}>
          <div className="hone-overview__say">
            <p>{step.cue}</p>
            <Rated kind="step" subject={stepKey(step.id, drill.id)}>
              <p>{step.question}</p>
            </Rated>
          </div>
        </Field>
      </div>
      {next.length ? (
        <div className="hone-overview__next">
          {next.map(({ step: to, stream: of }, i) => (
            <Button
              key={to.id}
              variant={i ? undefined : "ink"}
              size={i ? undefined : "big"}
              disabled={off}
              onClick={onward(to.id)}
            >
              <span>{to.name}</span> {!i && <small>{of.name}</small>}
            </Button>
          ))}
        </div>
      ) : (
        <Start
          drill={x}
          disabled={busy}
          onStart={() => startNow(props, drill.i, detail)}
          done={{
            on: !!kept,
            disabled: off || !!kept,
            press: () => void finish(id),
          }}
        >
          <Button wide disabled={busy} onClick={() => go("away", away.id)}>
            <Dumbbell aria-hidden /> {exercise(away.id)?.title}
          </Button>
        </Start>
      )}
    </Head>
  );
}

function Practice(props: HomeProps) {
  const { data, go, busy, jump, examples } = props;
  const kit = useJerseys();
  const { lead, coach, paired } = choices(data, true);
  const { next } = data;
  const head = {
    id: "hone-hub",
    title: OVERVIEW,
    name: NEXT_PRACTICE,
    sign: <Route aria-hidden />,
    tone: "training",
  } as const;
  if (!lead)
    return (
      <Head {...head}>
        <Nothing
          says="No drills yet"
          label={DRILLS}
          onPress={() => go("library")}
        />
      </Head>
    );
  const { i, x } = lead;
  const taught = paired ? coach : undefined;
  const study = taught?.study;
  const moment = study?.samples[0]?.jump;
  const example = taught?.example;
  const known = study?.title ?? (example && topics[example.key].name);
  const watch =
    study && moment && jump
      ? () => jump(moment, study.id)
      : example && (() => examples(example));
  return (
    <Head
      {...head}
      end={
        next?.kind === "practice" ? when(next.startsAt, data.now) : drillFact(x)
      }
    >
      <Field drill={x} lines={broken(x.title)}>
        <div className="hone-overview__say">
          <p>{taught?.cue ?? rinkCue(x.pair.show.title, x.pair.show, kit)}</p>
          {known && <p>{known}</p>}
        </div>
      </Field>
      <Start
        drill={x}
        disabled={busy}
        onStart={() => startNow(props, i, setupCode(x))}
      >
        {watch && (
          <Button wide onClick={watch}>
            <Clapperboard aria-hidden /> Watch play
          </Button>
        )}
        <Button wide onClick={() => go("plan")}>
          <ListChecks aria-hidden /> {GROUP_PLAN}
        </Button>
      </Start>
    </Head>
  );
}
