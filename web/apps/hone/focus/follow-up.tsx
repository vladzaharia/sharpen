import {
  Activity,
  ArrowRight,
  Dumbbell,
  Layers,
  Play,
  TrafficCone,
  UserRound,
} from "lucide-react";
import { Button, Disclosure } from "../../../../packages/ui/src";
import { monthDay } from "../../../../src/core/game-clock";
import type {
  LearningJump,
  LearningSample,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import { sessionCode } from "../../../../src/team/coaching/lesson-links";
import {
  lessonSession,
  lessonWorkout,
} from "../../../../src/team/coaching/lesson-session";
import { count, unitOf } from "../../../../src/team/coaching/reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { exercise, routine } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { plural, stamp } from "../../../team/format";
import type { Screen } from "../data";
import { DrillPreview } from "../lesson/preview";
import { replayClock } from "../replay/clock";
import { type Also, AlsoRows } from "../review/frame";
import { rows, type Selection } from "./model";

type Media = {
  jump: (value: LearningJump) => void;
  busy: boolean;
  staff: boolean;
};

function Sample({
  sample: s,
  label,
  selection,
  staff,
  jump,
  busy,
}: Media & {
  sample: LearningSample;
  label?: string;
  selection: Selection;
}) {
  const { scope, card } = selection;
  const privateView = !staff && scope !== "team" && scope !== "recap";
  const when = stamp(s.startsAt, Date.now() / 1000);
  function link(target?: LearningJump, other = false) {
    if (!target) return;
    const outcome =
      target.kind === "clip" && target.matched !== undefined
        ? teaching(target.key, target.matched)
        : undefined;
    const text =
      target.kind === "report"
        ? "Open report"
        : `${other ? "Compare" : "Watch"} ${replayClock(target.at)}${outcome && outcome !== "Review" ? `, ${outcome}` : ""}`;
    return (
      <button
        type="button"
        disabled={busy}
        aria-label={`${text}, ${when}`}
        onClick={() => jump(target)}
      >
        {target.kind !== "report" && <Play size={16} aria-hidden />}
        {text}
      </button>
    );
  }
  return (
    <div className="hf-sample">
      <div className="hf-line">
        <strong>
          {[label, s.title].filter(Boolean).join(", ")}
          <small>{when}</small>
        </strong>
        {s.count && (
          <span className="hf-count">
            {count(s.count)}
            {selection.card.key &&
              ` ${unitOf(selection.card.key, s.count.seen)}`}
          </span>
        )}
      </div>
      {privateView && card.source === "report" && s.fact && <p>{s.fact}</p>}
      {privateView && s.shift !== undefined && (
        <span>During reported shift {s.shift}</span>
      )}
      {(s.jump || s.other) && (
        <div className="hf-watch">
          {link(s.jump)}
          {link(s.other, true)}
        </div>
      )}
    </div>
  );
}

/** What a play has to have to be counted. */
export function Counts({ card }: { card: Opportunity }) {
  const topic = card.key && topics[card.key];
  return (
    topic && (
      <section className="hf-counts">
        <h2>What counts</h2>
        <p>{topic.observed}</p>
      </section>
    )
  );
}

export function Evidence({
  selection,
  recording,
  ...media
}: Media & {
  selection: Selection;
  recording?: string;
}) {
  const { focus } = selection;
  const { main, history } = rows(selection, recording);
  return (
    <div className="hf-samples">
      {main.map((row) => (
        <Sample
          key={row.sample.game}
          {...row}
          selection={selection}
          {...media}
        />
      ))}
      {focus?.baseline.count && !focus.latest && (
        <p className="hf-meta">No comparable follow-up yet.</p>
      )}
      {history.length > 0 && (
        <Disclosure
          className="hf-history"
          summary={`Other recordings (${history.length})`}
        >
          {history.map((sample) => (
            <Sample
              key={sample.game}
              sample={sample}
              selection={selection}
              {...media}
            />
          ))}
        </Disclosure>
      )}
    </div>
  );
}

export function Practice({
  staff,
  selection,
  go,
  busy,
  main,
}: {
  staff: boolean;
  /** Whether starting the drill is the one main action here. */
  main: boolean;
  selection: Selection;
  go: (page: Screen, detail?: string) => void;
  busy: boolean;
}) {
  const {
    card: { lesson },
    scope,
    focus,
  } = selection;
  const { ice, away, check, start } = lesson;
  const solo = !staff && start && previewDrill(start.i, start);
  const drill = previewDrill(ice.i, ice);
  const id = exerciseIds[away];
  const move = !staff && id && exercise(id);
  const session = lessonSession(lesson);
  const workoutKey = !staff && lessonWorkout(lesson);
  const workout = workoutKey ? routine(workoutKey) : undefined;
  const progress = !staff && scope === "personal" && focus?.practice;
  const ways: Also[] = [];
  if (session)
    ways.push({
      name: "Session",
      sign: TrafficCone,
      fact: `${session.setup.minutes} min`,
      label: `Session, ${session.setup.minutes} min, ${session.title}`,
      go: () => go("sessions", sessionCode(lesson)),
    });
  if (start && solo)
    ways.push({
      name: "Practice solo",
      sign: UserRound,
      fact: solo.title,
      label: `Practice solo, ${solo.title}`,
      go: () => go(start.i, start.detail),
    });
  if (move)
    ways.push({
      name: "TrainAway",
      sign: Activity,
      fact: move.title,
      label: `TrainAway, ${move.title}`,
      go: () => go("away", move.id),
    });
  if (workout?.minutes)
    ways.push({
      name: "Workout",
      sign: Dumbbell,
      fact: `${workout.minutes} min`,
      label: `Workout, ${workout.minutes} min, ${workout.title}`,
      go: () => go("away", workout.key),
    });
  const done: Also[] = [];
  if (progress) {
    done.push({
      name: plural(progress.ice, "OnIce session"),
      sign: Layers,
      go: () => go("log"),
    });
    if (progress.solo !== undefined)
      done.push({
        name: plural(progress.solo, "solo rehearsal"),
        sign: UserRound,
        go: () => go("log"),
      });
    done.push({
      name: plural(progress.away, "TrainAway workout"),
      sign: Dumbbell,
      go: () => go("away", "log"),
    });
  }
  return (
    <>
      {drill && (
        <section className="hone-frame__drill" aria-label="Drill">
          <header>
            <div>
              <h2>{drill.title}</h2>
              <p>
                {[
                  `${drill.minutes} min`,
                  drill.players,
                  ice.net && goaliePace(ice.i)?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </div>
            <DrillPreview className="hone-frame__drill-map" x={drill} />
          </header>
          <p>{check}</p>
          <div className="hone-frame__drill-go">
            <Button
              variant={main ? "primary" : "secondary"}
              disabled={busy}
              onClick={() => go(ice.i, ice.detail)}
            >
              Start {drill.title} <ArrowRight size={18} aria-hidden />
            </Button>
          </div>
        </section>
      )}
      <AlsoRows rows={ways} title="More practice" busy={busy} />
      {progress && (
        <AlsoRows
          rows={done}
          title={`Practiced since ${monthDay(focus.since, Date.now() / 1000)}`}
          busy={busy}
        />
      )}
    </>
  );
}
