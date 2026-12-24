import { Button, Disclosure, Panel } from "../../../../packages/ui/src";
import type {
  LearningJump,
  LearningSample,
} from "../../../../src/team/coaching/learning-types";
import { sessionCode } from "../../../../src/team/coaching/lesson-links";
import {
  lessonSession,
  lessonWorkout,
} from "../../../../src/team/coaching/lesson-session";
import { count } from "../../../../src/team/coaching/reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { exerciseIds } from "../../../../src/training/away/catalog";
import {
  equipmentLabel,
  exercise,
  routine,
  workload,
} from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { plural, stamp } from "../../../team/format";
import { Figure } from "../away/figure";
import type { Screen } from "../data";
import { DrillPreview } from "../lesson/preview";
import { replayClock } from "../replay/clock";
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
        : `${other ? "Compare" : "Watch"} ${replayClock(target.at)}${outcome && outcome !== "Review" ? ` · ${outcome}` : ""}`;
    return (
      <Button
        disabled={busy}
        aria-label={`${text} · ${when}`}
        onClick={() => jump(target)}
      >
        {text}
      </Button>
    );
  }
  return (
    <div className="hf-sample">
      <div className="hf-line">
        <strong>{[label, s.title].filter(Boolean).join(" · ")}</strong>
        {s.count && <span className="hf-count">{count(s.count)}</span>}
      </div>
      <div className="hf-line hf-meta">
        <span>{when}</span>
        {s.count && s.count.unclear > 0 && (
          <span>{s.count.unclear} unclear, excluded</span>
        )}
      </div>
      {privateView && card.source === "report" && s.fact && <p>{s.fact}</p>}
      {privateView && s.shift !== undefined && (
        <span>During reported shift {s.shift}</span>
      )}
      {(s.jump || s.other) && (
        <div className="hf-media">
          {link(s.jump)}
          {link(s.other, true)}
        </div>
      )}
    </div>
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
  const { card, focus } = selection;
  const topic = card.key && topics[card.key];
  const { main, history } = rows(selection, recording);
  return (
    <>
      {topic && (
        <div className="hf-reading">
          <p>{topic.observed}</p>
          <p className="hf-meta">Reviewed {topic.denom}</p>
        </div>
      )}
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
    </>
  );
}

export function Practice({
  staff,
  selection,
  go,
  busy,
}: {
  staff: boolean;
  selection: Selection;
  go: (page: Screen, detail?: string) => void;
  busy: boolean;
}) {
  const {
    card: { lesson },
    scope,
    focus,
  } = selection;
  const { ice, away, check, awayFocus, start } = lesson;
  const solo = !staff && start && previewDrill(start.i, start);
  const drill = previewDrill(ice.i, ice);
  const id = exerciseIds[away];
  const move = !staff && id && exercise(id);
  const session = lessonSession(lesson);
  const workoutKey = !staff && lessonWorkout(lesson);
  const workout = workoutKey ? routine(workoutKey) : undefined;
  const progress = !staff && scope === "personal" && focus?.practice;
  return (
    <section className="hf-stack">
      <Panel className="hf-training">
        {drill && (
          <div className="hf-task">
            <DrillPreview x={drill} />
            <div>
              <h3>{drill.title}</h3>
              <span className="hf-meta">
                {[
                  `${drill.minutes} min`,
                  drill.players,
                  ice.net && goaliePace(ice.i),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <p>{check}</p>
            <div className="hf-actions">
              <Button
                disabled={busy}
                onClick={() => go(ice.i, ice.detail)}
                aria-label={`OnIce · ${drill.title}`}
              >
                OnIce
              </Button>
              {session && (
                <Button
                  disabled={busy}
                  aria-label={`Session · ${session.setup.minutes} min · ${session.title}`}
                  onClick={() => go("sessions", sessionCode(lesson))}
                >
                  Session · {session.setup.minutes} min
                </Button>
              )}
            </div>
          </div>
        )}
        {start && solo && (
          <div className="hf-task">
            <DrillPreview x={solo} />
            <div>
              <h3>{solo.title}</h3>
              <span className="hf-meta">
                {solo.minutes} min · {solo.players}
              </span>
            </div>
            <p>{start.cue}</p>
            <Button
              disabled={busy}
              onClick={() => go(start.i, start.detail)}
              aria-label={`Practice solo · ${solo.title}`}
            >
              Practice solo
            </Button>
          </div>
        )}
        {move && (
          <div className="hf-task">
            <Figure id={move.id} time={50} />
            <div>
              <h3>{move.title}</h3>
              <span className="hf-meta">
                {workload(move)} · {equipmentLabel(move.equipment)}
              </span>
            </div>
            <p>{awayFocus}</p>
            <div className="hf-actions">
              <Button
                disabled={busy}
                onClick={() => go("away", move.id)}
                aria-label={`TrainAway · ${move.title}`}
              >
                TrainAway
              </Button>
              {workout?.minutes && (
                <Button
                  disabled={busy}
                  aria-label={`Workout · ${workout.minutes} min · ${workout.title}`}
                  onClick={() => go("away", workout.key)}
                >
                  Workout · {workout.minutes} min
                </Button>
              )}
            </div>
          </div>
        )}
      </Panel>
      {progress && (
        <div className="hf-progress">
          <h3>Private practice</h3>
          <span className="hf-meta">
            Since {stamp(focus.since, Date.now() / 1000)}
          </span>
          <div className="hf-media">
            <Button disabled={busy} onClick={() => go("log")}>
              {plural(progress.ice, "OnIce session")}
            </Button>
            {progress.solo !== undefined && (
              <Button disabled={busy} onClick={() => go("log")}>
                {plural(progress.solo, "solo rehearsal")}
              </Button>
            )}
            <Button disabled={busy} onClick={() => go("away", "log")}>
              {plural(progress.away, "TrainAway workout")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
