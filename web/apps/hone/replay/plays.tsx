import { ChevronLeft } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { IconButton, Poster } from "../../../../packages/ui/src";
import { watchClip } from "../../../../src/copy";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import { highlightNames } from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { FilmMoments } from "../film";
import { highlightStill, useStills } from "../film/stills";
import type { AnswerSide } from "./answer-paint";
import { stamps } from "./clock";
import {
  Drill,
  Learn,
  type PracticeActions,
  usePractice,
} from "./film-practice";
import { stack } from "./lines";
import { replayClock } from "./timeline";
import type { Desk } from "./use-desk";
import { usePlayhead } from "./use-playhead";
import { useWide } from "./use-wide";

export type Study = { play: ReplayPlay; step?: number };

/** What is open and the way back, where no page around it has them. */
export function Name({
  label,
  back,
  children,
}: {
  label: string;
  /** Only where the page has no ways to watch to go back by. */
  back?: () => void;
  children: ReactNode;
}) {
  if (!back) return <h2 className="hone-question__name">{children}</h2>;
  return (
    <header className="hone-question__name">
      <IconButton label={label} variant="quiet" onClick={back}>
        <ChevronLeft aria-hidden />
      </IconButton>
      <span>{children}</span>
    </header>
  );
}

/** What to watch for, as large as it fits. */
function Cue({ children }: { children: string }) {
  const wide = useWide();
  const lines = useMemo(
    () => (wide ? stack(children, 350, 230) : stack(children, 358, 118)),
    [wide, children],
  );
  return <Poster as="h2" lines={lines} cap={wide ? 0.2 : 0.12} />;
}

export function Highlight({
  item,
  desk,
  back,
  ...actions
}: PracticeActions & {
  item: ReplayHighlight;
  desk: Desk;
  back?: () => void;
}) {
  const { before, at, after } = item;
  const times = [before, at, after];
  const film = usePlayhead(desk, { start: before, end: after });
  const { near, pictures } = useStills({
    decision: highlightStill(desk.id, desk.highlights?.indexOf(item) ?? 0, "l")
      .picture,
  });
  const activity = usePractice(item, actions);
  return (
    <div className="hone-question" ref={near}>
      <Name label="Back to timeline" back={back}>
        {highlightNames[item.kind]}
      </Name>
      {activity?.cue && <Cue>{activity.cue}</Cue>}
      <Drill
        activity={activity}
        practice={actions.practice}
        watch={desk.watch}
        label="Watch highlight"
      />
      <FilmMoments
        film={film}
        moment={{ before, decision: at, after }}
        pictures={pictures}
        label="Highlight frames"
        middle="Play"
        times={stamps(times)}
      />
      <Learn activity={activity} learn={actions.learn} />
    </div>
  );
}

export function Breakdown({
  study: { play, step },
  onStep,
  run,
  back,
  index,
  answer,
  side,
  ...actions
}: PracticeActions & {
  study: Study;
  /** The play drawn, with the switch to it, and the side that shows. */
  answer?: ReactNode;
  side?: AnswerSide;
  index?: number;
  onStep: (n: number) => void;
  run: () => void;
  back?: () => void;
}) {
  const activity = usePractice(play, actions, index);
  return (
    <div className="hone-question">
      <Name label="All plays" back={back}>
        {play.title}
      </Name>
      {answer ?? <Cue>{play.cue}</Cue>}
      <Drill
        activity={activity}
        practice={actions.practice}
        watch={run}
        label={watchClip(replayClock(play.start))}
      />
      <ol className="hone-question__steps">
        {play.steps.map((s, i) => (
          <li key={s.seconds}>
            <button
              type="button"
              className="hone-question__step"
              aria-current={step === i ? "step" : undefined}
              onClick={() => onStep(i)}
            >
              <span className="hone-question__step-n">{i + 1}</span>
              <span className="hone-question__step-words">
                <b>{s.title}</b>
                {!!s.marks.length && (
                  <span className="hone-question__people">
                    {s.marks.map((m, j) => (
                      <span key={m.name + m.x}>
                        <i>{j + 1}</i> {m.name}
                      </span>
                    ))}
                  </span>
                )}
                {side !== "do" && <span>{s.read}</span>}
                {side !== "film" && <span>{s.action}</span>}
              </span>
              <time>{replayClock(s.seconds)}</time>
            </button>
          </li>
        ))}
      </ol>
      <p className="hone-room__meta">{play.limit}</p>
      <p>
        <b>Next time</b> {play.counter}
      </p>
      {activity?.rep && <p>{activity.rep}</p>}
      <Learn activity={activity} learn={actions.learn} />
    </div>
  );
}
