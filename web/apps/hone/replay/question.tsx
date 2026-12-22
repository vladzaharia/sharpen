import { ArrowRight, ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Button, IconButton } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { topics } from "../../../../src/team/coaching/topics";
import { FilmMoments, momentStills, partAt, useStills } from "../film";
import { Decision, type Moment } from "./moments";
import { Breakdown, Highlight } from "./plays";
import { questions } from "./stops";
import type { Desk } from "./use-desk";
import { usePlayhead } from "./use-playhead";

/** One stop in the film: what is asked there, and what it teaches. */
export function Question({ desk }: { desk: Desk }) {
  const { study, moment, highlight, state } = desk;
  return (
    <section aria-label="Question" ref={desk.detailPanel}>
      {study ? (
        <Breakdown
          study={study}
          index={desk.plays.indexOf(study.play)}
          onStep={desk.onStep}
          back={desk.back}
          {...desk.training}
          run={desk.watch}
        />
      ) : moment ? (
        <Asked key={moment.id} desk={desk} moment={moment} />
      ) : highlight ? (
        <Highlight
          item={highlight}
          {...desk.training}
          back={desk.back}
          now={
            desk.paused || (!state.playing && !state.loading && !state.ended)
              ? state.seconds
              : undefined
          }
          freeze={desk.freeze}
          watch={desk.watch}
        />
      ) : null}
    </section>
  );
}

const replies = [
  { value: "Yes", label: "Yes" },
  { value: "No", label: "No" },
];
/** "Which way does the puck go?" has no yes or no. */
const plain = /(^|, )(is|are|do|does|did|can)\b/i;

function Asked({ desk, moment }: { desk: Desk; moment: Moment }) {
  const { next, stops } = desk;
  const [before, decision, after] = questions[moment.key];
  // Back from a drill, the answer is still open.
  const [said, say] = useState<string | undefined>(
    desk.bookmark?.read === moment.id ? "" : undefined,
  );
  const film = usePlayhead(desk, moment);
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  const times = stops && {
    before: stops.times[0],
    decision: stops.times[1],
    after: stops.times[2],
  };
  const part = times && partAt(times, desk.state.seconds);
  return (
    <div className="hone-question" ref={near}>
      <header className="hone-question__name">
        <IconButton label="All moments" variant="quiet" onClick={desk.back}>
          <ChevronLeft aria-hidden />
        </IconButton>
        <span>{topics[moment.key].name}</span>
      </header>
      <h2 className="hone-question__question">{decision}</h2>
      {said === undefined ? (
        plain.test(decision) ? (
          <Slab
            label="Your answer"
            answer
            options={replies}
            value={null}
            onChange={say}
          />
        ) : (
          <Button onClick={() => say("")}>Show the answer</Button>
        )
      ) : (
        said && <p className="hone-question__said">You said {said}</p>
      )}
      {times && (
        <>
          <FilmMoments film={film} moment={times} pictures={pictures} />
          <div className="hone-question__look" aria-live="polite">
            {[before, after].map((line, i) => (
              <p
                key={line}
                aria-hidden={part !== (i ? "after" : "before") || undefined}
              >
                {line}
              </p>
            ))}
          </div>
        </>
      )}
      {said !== undefined && (
        <Decision
          moment={moment}
          watch={desk.watch}
          freeze={stops ? undefined : () => desk.freeze(moment.decision)}
          practice={desk.training.practice}
        />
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
