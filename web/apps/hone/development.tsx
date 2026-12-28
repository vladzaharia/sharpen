import { ArrowRight } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Action, Actions, Foot } from "../../../packages/ui/src";
import { SKILL_PLAN } from "../../../src/copy";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { exercise } from "../../../src/training/away/session";
import { goaliePace } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Task, Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { MovingStage } from "./away/moving";
import { plusPaint } from "./film";
import { FilmStyles } from "./film/styles";
import type { HomeProps } from "./hub";
import {
  StepActs,
  StepDrills,
  StepMain,
  StepTwin,
  StepWords,
} from "./learn/step";
import { iceStyle } from "./lesson/ice";
import { PlusMark } from "./mark";
import { HeavyName } from "./on-ice";
import { Head } from "./one/head";
import practice from "./practice/practice.css?url";
import { useWide } from "./replay/use-wide";
import { type Steps, stepsOf, useKept } from "./river/moves";
import { useOpenStreams } from "./river/open";
import { River } from "./river/river";
import workouts from "./workouts/workouts.css?url";

/** Every stream of the player, and one step of it at the side. */
export function SkillPlan({
  onBack,
  root,
  ...props
}: HomeProps & {
  onBack: () => void;
  root?: RefObject<HTMLDivElement | null>;
}) {
  const { data, go, busy } = props;
  const wide = useWide();
  const role = trainingPosition(data, false);
  const steps = stepsOf(props, role);
  const { kept, finish, leave } = useKept(steps);
  // The next step was chosen at the side, which starts over with it.
  const follow = useRef(false);
  // Theirs stands open on arrival. Later nothing opens or closes by itself.
  const [first] = useState(() => {
    const here = steps.find(steps.current)?.stream.id;
    return here ? [here] : [];
  });
  const [open, setOpen] = useOpenStreams(role, first);
  // Beside the river stands the next step of the stream they came for.
  const [pressed, press] = useState(() =>
    wide && open.length === 1
      ? steps.streams.find(
          ({ id, steps: rows }) =>
            id === open[0] && !rows.some((r) => r.step.id === steps.current),
        )?.next?.id
      : undefined,
  );
  const shown = kept ?? pressed ?? (wide ? steps.current : undefined);
  const at = steps.find(shown);
  const close = () => press(undefined);
  const main = shown && (
    <StepMain
      steps={steps}
      id={shown}
      busy={busy}
      finish={finish}
      leave={close}
      over={!wide}
    />
  );
  const number = (data.next ?? data.last)?.unit.find((u) => u.self)?.number;
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="hone-practice--page hone-river__page"
      style={iceStyle}
    >
      <Styles href={practice} />
      <PageBack onBack={onBack} disabled={busy} />
      <Head
        id="hone.development"
        title={SKILL_PLAN}
        name={
          <>
            <PlusMark label="Hone+" />
            <HeavyName name={SKILL_PLAN} />
          </>
        }
        tone="todo"
        back={{ label: "Back", press: onBack }}
        end={steps.total ? `${steps.total} done` : undefined}
      />
      <div className="hone-river__under">
        <River
          streams={steps.streams}
          current={steps.current}
          number={number}
          open={open}
          onOpen={setOpen}
          shown={wide ? shown : pressed}
          wide={wide}
          onStep={(id) => {
            leave();
            press(id);
          }}
        />
        <Foot>
          <Actions>
            <Action
              sign={<ArrowRight />}
              disabled={busy}
              onClick={() => go("onice", "skills")}
            >
              All skills
            </Action>
          </Actions>
        </Foot>
      </div>
      {at &&
        (wide ? (
          <Touches
            beside
            of={at.row.step.id}
            title={at.stream.name}
            paint={plusPaint}
          >
            <StepSide
              {...props}
              key={at.row.step.id}
              steps={steps}
              id={at.row.step.id}
              kept={kept}
              onward={() => {
                follow.current = true;
                leave();
                close();
              }}
              follow={follow}
              main={main}
            />
          </Touches>
        ) : (
          pressed && (
            <Task
              title={at.stream.name}
              paint={plusPaint}
              onClose={close}
              footer={main}
            >
              <StepSide {...props} steps={steps} id={pressed} onward={close} />
            </Task>
          )
        ))}
    </div>
  );
}

/** One step: how it looks, what to do, and what trains it. */
function StepSide({
  steps,
  id,
  kept,
  onward,
  follow,
  main,
  data,
  go,
  busy,
}: HomeProps & {
  steps: Steps;
  id: string;
  kept?: string;
  onward: () => void;
  follow?: RefObject<boolean>;
  main?: ReactNode;
}) {
  // The pressed button went with the side before: the keyboard goes on here.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (busy || !follow?.current) return;
    follow.current = false;
    const at = document.activeElement;
    if (!at || at === document.body)
      box.current
        ?.querySelector<HTMLElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
  }, [busy, follow]);
  const [time, move] = useState(0);
  const [playing] = useState(
    () => !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const card = steps.card(id);
  if (!card) return null;
  const away = exercise(card.exercise.id);
  return (
    <div ref={box} className="hone-step" data-side="">
      <FilmStyles href={workouts} />
      <StepTwin
        card={card}
        go={go}
        figure={
          away && (
            <MovingStage
              id={away.id}
              label={away.title}
              time={time}
              playing={playing}
              move={move}
              press={() => go("away", away.id)}
              opens
            />
          )
        }
      />
      <StepWords card={card} cap={0.105} line="" />
      <StepActs
        card={card}
        steps={steps}
        kept={kept}
        onward={onward}
        main={main}
        go={go}
        busy={busy}
      />
      <p className="hf-meta hone-step__target">
        {card.x.target}
        {card.x.selectedGoalie &&
          `, ${goaliePace(card.drill.i)?.toLowerCase()}`}
      </p>
      <StepDrills data={data} card={card} go={go} />
    </div>
  );
}
