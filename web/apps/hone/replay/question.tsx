import { ArrowRight, Check } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Climb, Poster } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { topics } from "../../../../src/team/coaching/topics";
import type { Scene } from "../../../../src/training/motion";
import { FilmMoments, momentStills, partAt, useStills } from "../film";
import { Rated } from "../rated";
import { Answer, TaughtAnswer } from "./answer";
import { answerWords } from "./answer-words";
import type { Asked } from "./asked";
import { stamps } from "./clock";
import { JerseyFrames } from "./jersey-frames";
import { headline, stack } from "./lines";
import { type Moment, Next, Seen } from "./moments";
import { Breakdown, Highlight, Name } from "./plays";
import { questions } from "./stops";
import type { Desk } from "./use-desk";
import { usePlayhead } from "./use-playhead";
import { useWide } from "./use-wide";

/** Where the drawn play puts its steps, their words and its play button. */
export type Slots = Record<"strip" | "names" | "row", HTMLElement | null> & {
  compare?: HTMLElement | null;
};

/** One stop in the film: what is asked there, and what it teaches. */
export function Question({
  desk,
  asked,
  slots,
  embedded,
  three,
}: {
  desk: Desk;
  asked: Asked;
  slots: Slots;
  /** It stands inside another page, without the ways to watch. */
  embedded: boolean;
  three?: boolean;
}) {
  const { study, moment, highlight, detailPanel } = desk;
  // Whatever was pressed is gone: the row that opened it, an answer, the way to
  // the next one. With nothing else holding the focus, the question takes it.
  const opening = useRef(true);
  const { said } = asked;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as these change.
  useLayoutEffect(() => {
    // Inside another page it does not take the focus just by being there.
    const first = opening.current;
    opening.current = false;
    if (!(first && embedded) && document.activeElement === document.body)
      detailPanel.current?.focus({ preventScroll: true });
  }, [said, moment?.id]);
  return (
    <section aria-label="Question" tabIndex={-1} ref={detailPanel}>
      {/* It stands before the answer does, so the answer is read out. */}
      <p className="sr-only" role="status">
        {moment && said !== undefined
          ? answerWords(moment, moment.goalie).film
          : ""}
      </p>
      {study ? (
        <Breakdown
          study={study}
          index={desk.plays.indexOf(study.play)}
          onStep={(step) => {
            asked.turn("film");
            desk.onStep(step);
          }}
          back={embedded ? desk.back : undefined}
          {...desk.training}
          run={() => {
            asked.turn("film");
            desk.watch();
          }}
          side={asked.taught && asked.side}
          answer={
            asked.taught && (
              <Taught
                key={study.play.start}
                play={study.play}
                scene={asked.taught}
                three={!embedded && three}
                {...{ desk, asked, slots }}
              />
            )
          }
        />
      ) : moment ? (
        <Ask
          key={moment.id}
          three={!embedded && three}
          {...{ desk, moment, asked, slots, embedded }}
        />
      ) : highlight ? (
        <Highlight
          key={highlight.at}
          item={highlight}
          desk={desk}
          back={embedded ? desk.back : undefined}
          {...desk.training}
        />
      ) : null}
    </section>
  );
}

/** A taught play has the same two sides as a clip of the reader's own. */
function Taught({
  play,
  scene,
  three,
  desk,
  asked,
  slots,
}: {
  play: ReplayPlay;
  scene: Scene;
  three?: boolean;
  desk: Desk;
  asked: Asked;
  slots: Slots;
}) {
  const film = usePlayhead(desk, play);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setStage(desk.box.current), [desk.box]);
  return (
    <TaughtAnswer
      play={play}
      scene={scene}
      three={three}
      film={film}
      side={asked.side}
      onSide={asked.turn}
      stage={stage}
      controls={asked.play}
      onPlaying={asked.setDrawing}
      self={desk.self}
      heads
      {...slots}
    />
  );
}

const replies = [
  { value: "Yes", label: "Yes" },
  { value: "No", label: "No" },
];
/** "Which way does the puck go?" has no yes or no. */
const plain = /(^|, )(is|are|do|does|did|can)\b/i;

/** Now, unless the film is moving: the second a frame stands at. */
export const frozenAt = ({ state }: Desk) =>
  state.playing || state.loading || state.ended ? undefined : state.seconds;

function Ask({
  desk,
  moment,
  asked,
  slots,
  embedded,
  three,
}: {
  desk: Desk;
  moment: Moment;
  asked: Asked;
  slots: Slots;
  embedded: boolean;
  three?: boolean;
}) {
  const { next, stops } = desk;
  const { said, say, side, turn } = asked;
  const [before, asks, after] = questions[moment.key];
  const decision = headline(asks);
  const wide = useWide();
  const lines = useMemo(
    () => (wide ? stack(decision, 350, 230) : stack(decision, 358, 118)),
    [wide, decision],
  );
  const film = usePlayhead(desk, moment);
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  const [stage, setStage] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setStage(desk.box.current), [desk.box]);
  const times = stops && {
    before: stops.times[0],
    decision: stops.times[1],
    after: stops.times[2],
  };
  const part = times && partAt(times, desk.state.seconds);
  const open = said !== undefined;
  return (
    <div className="hone-question" ref={near} data-rated>
      {embedded && (
        <Name label="All moments" back={desk.back}>
          {topics[moment.key].name}
        </Name>
      )}
      {open ? (
        <>
          {said && (
            <div className="hone-question__said">
              <Climb>
                <Check aria-hidden />
                You said {said}
              </Climb>
            </div>
          )}
          <Answer
            moment={moment}
            three={three}
            film={film}
            goalie={moment.goalie}
            side={side}
            onSide={turn}
            stage={stage}
            self={desk.self}
            play={asked.play}
            onPlaying={asked.setDrawing}
            heads
            {...slots}
          />
          <Next
            moment={moment}
            watch={() => {
              turn("film");
              desk.watch();
            }}
            freeze={
              stops
                ? undefined
                : () => {
                    turn("film");
                    desk.freeze(moment.decision);
                  }
            }
            practice={
              desk.training.practice &&
              ((...drill) => {
                turn("do");
                desk.training.practice?.(...drill);
              })
            }
          />
          <h2 className="hone-question__again">{decision}</h2>
        </>
      ) : (
        <>
          <Poster as="h2" lines={lines} cap={wide ? 0.3 : 0.15} />
          {plain.test(decision) ? (
            <Slab
              label="Your answer"
              answer
              options={replies}
              value={null}
              onChange={say}
            />
          ) : (
            <Button variant="primary" onClick={() => say("")}>
              Show the answer
            </Button>
          )}
        </>
      )}
      {times && (
        <FilmMoments
          film={film}
          moment={times}
          pictures={pictures}
          times={stamps(Object.values(times))}
          onPick={() => turn("film")}
        />
      )}
      {times && (
        <div
          className="hone-question__look"
          aria-live={desk.state.playing ? "off" : "polite"}
        >
          {[before, after].map((line, i) => (
            <p
              key={line}
              aria-hidden={part !== (i ? "after" : "before") || undefined}
            >
              {line}
            </p>
          ))}
        </div>
      )}
      {desk.jersey && (
        <JerseyFrames
          frames={desk.jersey}
          current={frozenAt(desk)}
          freeze={(time) => {
            turn("film");
            desk.showJersey(time);
          }}
        />
      )}
      {open && (
        <Rated kind="play" subject={moment.rate} own={moment.own}>
          <Seen moment={moment} />
        </Rated>
      )}
      {next && (
        <button
          type="button"
          className="hone-question__next"
          onClick={() => desk.pick(next)}
        >
          Next question
          <ArrowRight aria-hidden />
        </button>
      )}
    </div>
  );
}
