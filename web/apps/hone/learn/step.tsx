import { Check, Dumbbell, Gauge, Timer } from "lucide-react";
import type { ReactNode } from "react";
import {
  Action,
  Actions,
  type BlockProps,
  Button,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import {
  DONE_TODAY,
  NEXT_STEP,
  PICK_STEP,
  SUGGESTED_STEP,
} from "../../../../src/copy";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { stepKey } from "../../../../src/team/coaching/rating-types";
import {
  type StepCard,
  stepCard,
  stepDrills,
} from "../../../../src/team/coaching/step-card";
import { exercise } from "../../../../src/training/away/session";
import { useSignal } from "../../../offline/signal";
import { Task } from "../../../shell/side";
import { Still } from "../away/moving";
import { DrillRow, DrillStill, plusPaint } from "../film";
import { FilmStyles } from "../film/styles";
import type { HomeProps } from "../hub";
import { PlusMark } from "../mark";
import { Rated } from "../rated";
import { broken } from "../replay/answer";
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
  card: { step, line, drill },
  cap,
}: {
  card: StepCard;
  cap: number;
}) {
  return (
    <div className="hone-step__say" data-rated>
      <p className="hone-step__why">{line}</p>
      <Poster lines={broken(step.name)} cap={cap} as="p" />
      <p className="hone-step__cue">{step.cue}</p>
      <Rated kind="step" subject={stepKey(step.id, drill.id)}>
        <p>{step.question}</p>
      </Rated>
    </div>
  );
}

/** The drill is the main action until it is done and the exercise is not. */
export function StepActs({
  card: { x, drill, detail, exercise: move },
  go,
  busy,
}: Pick<Props, "go" | "busy"> & { card: StepCard }) {
  const after = drill.done && !move.done;
  return (
    <div className="hone-step__go">
      <Button
        variant={after ? undefined : "primary"}
        size="big"
        disabled={busy}
        onClick={() => go(drill.i, detail)}
      >
        <Line sign={<Timer aria-hidden />} name={x.title} done={drill.done}>
          {x.minutes} min
        </Line>
      </Button>
      <Button
        variant={after ? "primary" : undefined}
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

/** Every step under its group. A press picks it. */
export function StepList({
  data,
  send,
  busy,
  card,
  picked,
}: Pick<Props, "data" | "send" | "busy"> & {
  card: StepCard;
  picked?: () => void;
}) {
  const online = useSignal().on;
  const position = trainingPosition(data, false);
  const pick = async (skill: string) => {
    if (await send({ op: "goal", position, skill })) picked?.();
  };
  const row = (id: string, name: string, meta: string | undefined) => {
    const chosen = card.why ? id === card.step.id : !id;
    return (
      <ListRow
        key={id}
        name={name}
        meta={meta}
        fact={chosen && <Check aria-hidden />}
        open={
          <button
            type="button"
            aria-current={chosen || undefined}
            disabled={busy || !online}
            onClick={() => void (chosen ? picked?.() : pick(id))}
          />
        }
      />
    );
  };
  return (
    <div className="hone-step__list">
      <FilmStyles href={css} />
      <RowList label={SUGGESTED_STEP} cells={{ fact: true }}>
        {row("", SUGGESTED_STEP, card.suggested?.name)}
      </RowList>
      {card.groups.map(({ name, steps }) => (
        <Group key={name} name={name}>
          <RowList label={name} cells={{ fact: true }}>
            {steps.map((step) => row(step.id, step.name, step.cue))}
          </RowList>
        </Group>
      ))}
    </div>
  );
}

/** The list at the side. It closes on a pick. */
export function StepPicker({
  onClose,
  ...props
}: Pick<Props, "data" | "send" | "busy"> & { onClose: () => void }) {
  const card = stepCard(props.data, trainingPosition(props.data, false));
  return (
    card && (
      <Task title={PICK_STEP} paint={plusPaint} onClose={onClose}>
        <StepList {...props} card={card} picked={onClose} />
      </Task>
    )
  );
}

export const PickAction = ({
  busy,
  onClick,
}: {
  busy: boolean;
  onClick: () => void;
}) => (
  <Action sign={<Gauge />} disabled={busy} onClick={onClick}>
    {PICK_STEP}
  </Action>
);

/** The step on the home of training. */
export function stepBlock(
  props: HomeProps,
  pick: () => void,
): Omit<BlockProps, "id"> | undefined {
  const card = stepCard(props.data, trainingPosition(props.data, false));
  if (!card) return;
  const line = {
    sign: <PlusMark label="Hone+" />,
    name: NEXT_STEP,
  };
  return {
    paint: plusPaint,
    shut: { ...line, fact: card.step.name },
    opened: line,
    children: (
      <div className="hone-step" key={card.step.id}>
        <StepTwin card={card} go={props.go} />
        <StepWords card={card} cap={0.105} />
        <StepActs card={card} go={props.go} busy={props.busy} />
        <Foot>
          <Actions>
            <PickAction busy={props.busy} onClick={pick} />
          </Actions>
        </Foot>
      </div>
    ),
  };
}
