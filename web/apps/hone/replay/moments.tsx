import { Pause, Play, Repeat, Route } from "lucide-react";
import { Button } from "../../../../packages/ui/src";
import { watchClip } from "../../../../src/copy";
import { goalieQuestions } from "../../../../src/team/coaching/goalie-questions";
import {
  goalieCounters,
  roleOf,
  unitOf,
} from "../../../../src/team/coaching/reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  type ClipMarker,
  type ControlWindow,
  type Finding,
  type Metric,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneData, Recap } from "../../../../src/team/coaching/view";
import { catalogEntry } from "../../../../src/training/summary";
import { drillFor } from "../training-choice";
import { answerWords } from "./answer-words";
import type { ReviewFrame } from "./stops";
import { type Jump, replayClock } from "./timeline";

export type Moment = ReviewFrame & {
  id: string;
  start: number;
  end: number;
  scope: string;
  control?: ControlWindow[];
  matched: boolean;
  goalie: boolean;
  hits: number;
  seen: number;
  unclear: number;
  /** The clip it was found in, by which its pictures are kept. */
  clip?: string;
  stills?: ClipMarker["stills"];
  /** What the answer is rated as, for a viewer who rates. */
  rate?: string;
  /** It is about the reader themselves. */
  own?: boolean;
};

// A game can have a failed recovery copy and a later analyzed recording.
// A cue belongs to one particular movie, not just the same day or opponent.
export function moments(
  data: Pick<HoneData, "plus" | "evidence"> & {
    reviews?: Pick<Recap, "gameId" | "role" | "personId">[];
  },
  game: ReplayListing,
  staff = false,
): Jump[] {
  const items = new Map<string, Jump>();
  const report = data.evidence;
  if (!data.plus || !report) return [];
  // Only Stride supplies a single viewer's recaps. Rally's list belongs
  // to the bench and can include multiple skaters and goalies.
  const own = staff
    ? []
    : (data.reviews ?? []).filter((r) => r.gameId === game.game);
  const goalie =
    own.length === 1 &&
    own[0]?.role === "goalie" &&
    !!own[0].personId &&
    !report.personal.some(
      (f) =>
        roleOf(f) === "skater" &&
        f.games.some((g) => g.id === game.game && g.seen > 0),
    );
  function add(findings: Finding[], scope: string, personal = false) {
    for (const f of findings) {
      for (const g of f.games) {
        if (g.id !== game.game || !g.seen) continue;
        for (const c of g.clips) {
          if (!c.replay || c.reel !== game.id || c.angle !== "rink") continue;
          const { start, end } = c.replay;
          const id = `${c.id}/${f.key}`;
          if (
            items.has(id) ||
            !(start >= 0 && c.at >= start && c.at < end && end <= game.seconds)
          )
            continue;
          const { key } = f;
          const print =
            personal &&
            c.print &&
            Number.isInteger(c.print.number) &&
            c.print.number >= 0 &&
            c.print.number <= 99
              ? c.print
              : undefined;
          const moment = {
            id,
            key,
            start,
            end,
            scope,
            decision: c.at,
            ...(c.control?.length && {
              control: c.control.filter(
                (w) => w.control !== "player" || !!print,
              ),
            }),
            ...(print && { print }),
            ...(c.sequence && { sequence: c.sequence }),
            matched: c.matched,
            goalie,
            hits: g.hits,
            seen: g.seen,
            unclear: g.unclear,
            clip: c.id,
            ...(c.stills && { stills: c.stills }),
            ...(c.rate && { rate: c.rate, own: personal }),
          };
          items.set(id, {
            moment,
            at: start,
            end,
            stamp: c.at,
            name: topics[key].name,
            detail: `${scope}, ${teaching(key, c.matched)}`,
            ...(["Improve", "Repeat"].includes(teaching(key, c.matched)) && {
              made: c.matched,
            }),
          });
        }
      }
    }
  }
  add(report.personal, "You", !staff);
  for (const matchup of report.matchups)
    add(matchup.findings, `Against ${matchup.name}`);
  add(report.team, "Team");
  for (const scout of report.scouts) add(scout.findings, scout.name);
  return Array.from(items.values()).sort(
    (a, b) => (a.stamp ?? a.at) - (b.stamp ?? b.at),
  );
}

// Describe the visible test. A negative observation doesn't establish why
// the attempt failed or whether a referee made a call.
const focus: Partial<Record<Metric, string>> = {
  onTime:
    "Pause at the blue line. Compare the puck with your teammate’s back skate.",
  touch:
    "Check the first stride after the catch. Is the puck still within stick reach?",
  returning: "At the top of the circle, who has the inside lane to the net?",
  change: "As the replacement steps on, who protects the middle?",
  ...goalieQuestions,
  scout16: "Where is their goalie when the puck reaches the end boards?",
  scout17: "Where is the second attacker when the rebound comes loose?",
  press1:
    "Watch the forechecker’s route. Is there an open outlet before the blue line?",
  press2: "Watch the second forechecker. Which passing lane stays open?",
  ownClear:
    "Follow the clear from the defending half. Look for a touch before the far goal line.",
  offside: "Did your teammate keep a skate back until the puck crossed?",
  retrieval: "Track the first pass from the pickup to the receiver’s stick.",
  finish: "Trace the shot toward the posts. Is there a clear lane?",
  support:
    "Freeze before the first pass. Is the receiver clear of the checker’s stick?",
};

/** What to do about a moment next time, and the drill for it. */
export function advice({ key, matched, goalie }: Moment) {
  const topic = topics[key];
  const opponent = topic.kind === "scout";
  // Nothing was shown, so there is nothing to answer yet.
  if (opponent && !matched) return {};
  const counter = opponent && goalie ? goalieCounters[key] : undefined;
  const skaters = goalie && !counter && topic.kind !== "goalie";
  return {
    skaters,
    action: counter?.action ?? topic.action,
    more: counter ? undefined : topic.more,
    drill: skaters ? undefined : drillFor(key, opponent && goalie),
  };
}

/** The drill first, and the play once more beside it. */
export function Next({
  moment,
  watch,
  freeze,
  practice,
}: {
  moment: Moment;
  watch: () => void;
  freeze?: () => void;
  practice?: (i: number, setup: string) => void;
}) {
  const { drill } = advice(moment);
  return (
    <>
      {practice && drill ? (
        <div className="hone-question__duo">
          <Button
            variant="primary"
            onClick={() => practice(drill.i, drill.detail)}
          >
            <Route aria-hidden />
            <span>{drill.x.title}</span>
            <em>{catalogEntry(drill.i).summary.minutes} min</em>
          </Button>
          <Button
            aria-label={watchClip(replayClock(moment.start))}
            title={watchClip(replayClock(moment.start))}
            onClick={watch}
          >
            <Repeat aria-hidden />
          </Button>
        </div>
      ) : (
        <Button variant="primary" onClick={watch}>
          <Play aria-hidden />
          {watchClip(replayClock(moment.start))}
        </Button>
      )}
      {freeze && (
        <Button onClick={freeze}>
          <Pause aria-hidden />
          Freeze at {replayClock(moment.decision)}
        </Button>
      )}
    </>
  );
}

/** Whose moment it is, what to look for in it, and how often it was seen. */
export function Seen({ moment }: { moment: Moment }) {
  const { key, matched, scope, hits, seen } = moment;
  const topic = topics[key];
  const { skaters, action, more } = advice(moment);
  const { play } = answerWords(moment, moment.goalie);
  // What the answer above already says is not said again.
  const look = matched
    ? topic.observed
    : topic.kind === "scout"
      ? undefined
      : focus[key];
  return (
    <div className="hone-question__seen">
      <p className="hone-question__often">
        <b>
          {hits} of {seen}
        </b>{" "}
        {unitOf(key, seen)}
      </p>
      <h3>
        {scope}, {teaching(key, matched)}
      </h3>
      {look && <p>{look}</p>}
      {skaters && <h3>For our skaters</h3>}
      {action && !play && <p>{action}</p>}
      {more && <p>{more}</p>}
    </div>
  );
}
