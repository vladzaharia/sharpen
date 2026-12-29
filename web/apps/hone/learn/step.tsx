import { Check, Dumbbell, Timer, Waypoints } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  type BlockProps,
  Button,
  ConfirmDialog,
  Foot,
  Group,
  Poster,
} from "../../../../packages/ui/src";
import { move } from "../../../../packages/ui/src/motion";
import {
  DONE_TODAY,
  EVERY_STEP_DONE,
  FOCUS_STEP,
  marksSteps,
  NEXT_STEP,
  SKILL_PLAN,
  START_HERE,
  STEP_DONE,
  STEP_NOT_DONE,
} from "../../../../src/copy";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { stepKey } from "../../../../src/team/coaching/rating-types";
import {
  type StepCard,
  stepDrills,
} from "../../../../src/team/coaching/step-card";
import { exercise } from "../../../../src/training/away/session";
import type { Position } from "../../../../src/training/platform";
import { useSignal } from "../../../offline/signal";
import { Still } from "../away/moving";
import { DrillRow, DrillStill, plusPaint } from "../film";
import { FilmStyles } from "../film/styles";
import type { HomeProps } from "../hub";
import { PlusMark } from "../mark";
import { Rated } from "../rated";
import { broken } from "../replay/answer";
import { nextUp, type Steps, stepsOf, useKept } from "../river/moves";
import { setupCode } from "../training-choice";
import css from "./step.css?url";

type Props = Pick<HomeProps, "data" | "go" | "send" | "busy">;

/** The exercise and the drill of a step, side by side. Each opens its page. */
export function StepTwin({
  card: { x, drill, detail, exercise: move },
  go,
  figure,
}: Pick<Props, "go"> & {
  card: StepCard;
  /** The exercise in motion, where the page has it. */
  figure?: ReactNode;
}) {
  const title = exercise(move.id)?.title;
  return (
    <div className="hone-step__twin">
      <FilmStyles href={css} />
      {figure ? (
        <div className="hone-step__gym hone-step__gym--moves">{figure}</div>
      ) : (
        <button
          type="button"
          className="hone-step__gym"
          aria-label={`Open ${title}`}
          onClick={() => go("away", move.id)}
        >
          <Still id={move.id} />
        </button>
      )}
      <button
        type="button"
        className="hone-step__ice"
        aria-label={`Open ${x.title}`}
        onClick={() => go(drill.i, detail)}
      >
        <DrillStill drill={x} />
      </button>
    </div>
  );
}

/** The step in words: whose it is, its name, what to do and what to ask. */
export function StepWords({
  card: { step, line: own, drill },
  line = own,
  cap,
}: {
  card: StepCard;
  /** Instead of whose step it is. */
  line?: ReactNode;
  cap: number;
}) {
  return (
    <div className="hone-step__say" data-rated>
      <FilmStyles href={css} />
      {line && <p className="hone-step__why">{line}</p>}
      <Poster lines={broken(step.name)} cap={cap} as="p" />
      <p className="hone-step__cue">{step.cue}</p>
      <Rated kind="step" subject={stepKey(step.id, drill.id)}>
        <p>{step.question}</p>
      </Rated>
    </div>
  );
}

/** The one thing to do with a step: done where the player is, else to go
 * there. Going past others marks those too, so it asks. */
export function StepMain({
  steps,
  id,
  busy,
  finish,
  leave,
  over = false,
  second = false,
}: Pick<Props, "busy"> & {
  steps: Steps;
  id: string;
  finish: (id: string) => Promise<boolean>;
  /** Once it is kept. */
  leave?: () => void;
  /** The step stands over the river: it goes first, so that the line is seen. */
  over?: boolean;
  /** Something else is the main thing on the page. */
  second?: boolean;
}) {
  const online = useSignal().on;
  const [asked, ask] = useState(false);
  const state = steps.find(id)?.row.state;
  const off = busy || !online;
  if (!state) return null;
  const act = (what: (id: string) => Promise<boolean>) => async () => {
    if (over) leave?.();
    if ((await what(id)) && !over) leave?.();
  };
  const here = id === steps.current;
  if (state === "done" && !here)
    return (
      <div className="hone-step__two">
        <Button size="big" disabled={off} onClick={() => steps.reopen(id)}>
          {STEP_NOT_DONE}
        </Button>
        <Button size="big" disabled={off} onClick={act(steps.focus)}>
          {FOCUS_STEP}
        </Button>
      </div>
    );
  const ahead = state === "ahead";
  const word = here ? STEP_DONE : ahead ? START_HERE : FOCUS_STEP;
  return (
    <>
      <Button
        variant={second ? undefined : "primary"}
        size={second ? undefined : "big"}
        wide={second}
        disabled={off}
        onClick={ahead ? () => ask(true) : act(here ? finish : steps.focus)}
      >
        {here && <Check aria-hidden />}
        {word}
      </Button>
      {asked && (
        <ConfirmDialog
          title={word}
          confirm={word}
          busy={busy}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            void act(here ? finish : steps.start)();
          }}
        >
          <p>{marksSteps(steps.before(id).length + (here ? 1 : 0))}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

const PLACES = ["first", "second", "third"];

/** What there is to do with a step: the main thing, its drill and its exercise.
 * Once it is done, the steps to go on with stand in the same three places. */
export function StepActs({
  card: { x, drill, detail, exercise: move },
  steps,
  kept,
  onward,
  main,
  go,
  busy,
}: Pick<Props, "go" | "busy"> & {
  card: StepCard;
  steps: Steps;
  /** The step that was just done. */
  kept?: string;
  /** The next one is chosen: the one that is done may go. */
  onward: () => void;
  main?: ReactNode;
}) {
  const online = useSignal().on;
  const next = kept ? nextUp(steps, kept) : [];
  const empty = next.length ? PLACES.slice(next.length) : [];
  // The pressed button makes room for others: the keyboard goes on from there.
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(kept);
  useEffect(() => {
    if (busy || was.current === kept) return;
    was.current = kept;
    const at = document.activeElement;
    if (!at || at === document.body || box.current?.contains(at))
      box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [kept, busy]);
  return (
    <div ref={box} className="hone-step__go" data-main={main ? "" : undefined}>
      {next.length ? (
        next.map(({ step, stream }, i) => (
          <Button
            key={step.id}
            variant={i ? undefined : "primary"}
            size="big"
            disabled={busy || !online}
            onClick={async () => (await steps.pick(step.id)) && onward()}
          >
            <span className="hone-step__next">
              <span>{step.name}</span> <small>{stream.name}</small>
            </span>
          </Button>
        ))
      ) : (
        <>
          {main}
          <Button
            size="big"
            disabled={busy}
            onClick={() => go(drill.i, detail)}
          >
            <Line sign={<Timer aria-hidden />} name={x.title} done={drill.done}>
              {x.minutes} min
            </Line>
          </Button>
          <Button
            size="big"
            disabled={busy}
            onClick={() => go("away", move.id)}
          >
            <Line
              sign={<Dumbbell aria-hidden />}
              name={exercise(move.id)?.title}
              done={move.done}
            />
          </Button>
        </>
      )}
      {empty.map((place) => (
        <span key={place} />
      ))}
    </div>
  );
}

function Line({
  sign,
  name,
  done,
  children,
}: {
  sign: ReactNode;
  name?: string;
  done: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="hone-step__line">
      <span>
        {sign}
        {name}
      </span>
      {done ? (
        <b>
          <Check aria-hidden />
          {DONE_TODAY}
        </b>
      ) : (
        children && <b>{children}</b>
      )}
    </span>
  );
}

/** The drills of the step. The ones already practiced have their mark. */
export function StepDrills({
  data,
  card: { step, drill },
  go,
  across,
}: Pick<Props, "data" | "go"> & { card: StepCard; across?: number }) {
  return (
    <Group name="Drills">
      <DrillRow
        label={step.name}
        across={across}
        current={String(drill.i)}
        drills={stepDrills(step).map(({ i, x }) => ({
          id: String(i),
          drill: x,
          name: x.title,
          note: `${x.minutes} min`,
          done: data.practice.log.some(({ drills }) => drills.includes(i)),
        }))}
        onPick={(id) => {
          const found = stepDrills(step).find(({ i }) => String(i) === id);
          if (found) go(found.i, setupCode(found.x));
        }}
      />
    </Group>
  );
}

export const PlanAction = ({ go, busy }: Pick<Props, "go" | "busy">) => (
  <Action
    sign={<Waypoints />}
    disabled={busy}
    onClick={() => go("development")}
  >
    {SKILL_PLAN}
  </Action>
);

/** The step on a page of its own: the one they are on, or the one just done. */
export function useStep(props: Pick<Props, "data" | "send">, role: Position) {
  const steps = stepsOf(props, role);
  const { kept, finish, leave } = useKept(steps);
  const id = kept ?? steps.current;
  return { steps, kept, finish, leave, id, card: steps.card(id) };
}

const StepAlone = ({ role, ...props }: Props & { role: Position }) => (
  <StepHome {...props} at={useStep(props, role)} cap={0.105} />
);

/** The step the player is on, with everything to do about it. */
export function StepHome({
  at: { steps, kept, finish, leave, id, card },
  cap,
  children,
  go,
  busy,
}: Pick<Props, "go" | "busy"> & {
  at: ReturnType<typeof useStep>;
  cap: number;
  /** More places to go, beside the skill plan. */
  children?: ReactNode;
}) {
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
  // Everything is done: no step stands here as if it came next.
  if (!id)
    return (
      <div className="hone-step">
        <FilmStyles href={css} />
        <div className="hone-step__say">
          <Poster lines={broken(EVERY_STEP_DONE)} cap={cap} as="p" />
        </div>
        <Foot>
          <Actions>
            <PlanAction go={go} busy={busy} />
            {children}
          </Actions>
        </Foot>
      </div>
    );
  if (!card) return null;
  return (
    <div className="hone-step">
      <div ref={body} className="hone-step__body">
        <StepTwin card={card} go={go} />
        <StepWords
          card={card}
          cap={cap}
          line={
            // It keeps its height, so that "Done" moves nothing.
            kept ? STEP_DONE : card.line || "\u00a0"
          }
        />
      </div>
      <StepActs
        card={card}
        steps={steps}
        kept={kept}
        onward={leave}
        go={go}
        busy={busy}
        main={<StepMain steps={steps} id={id} busy={busy} finish={finish} />}
      />
      <Foot>
        <Actions>
          <PlanAction go={go} busy={busy} />
          {children}
        </Actions>
      </Foot>
    </div>
  );
}

/** The step on the home of training. */
export function stepBlock(
  props: HomeProps,
): Omit<BlockProps, "id"> | undefined {
  const role = trainingPosition(props.data, false);
  const { current, find } = stepsOf(props, role);
  const line = {
    sign: <PlusMark label="Hone+" tag />,
    name: NEXT_STEP,
  };
  return {
    paint: plusPaint,
    shut: {
      ...line,
      fact: find(current)?.row.step.name ?? EVERY_STEP_DONE,
    },
    opened: line,
    children: <StepAlone {...props} role={role} />,
  };
}
