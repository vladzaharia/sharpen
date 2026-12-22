import { ArrowRight, ChevronLeft, Pause, Play } from "lucide-react";
import { Button, IconButton, Panel } from "../../../../packages/ui/src";
import { goalieQuestions } from "../../../../src/team/coaching/goalie-questions";
import { goalieCounters, roleOf } from "../../../../src/team/coaching/reads";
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
import { drillFor } from "../training-choice";
import { questions, type ReviewFrame } from "./stops";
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
          };
          items.set(id, {
            moment,
            at: start,
            end,
            stamp: c.at,
            name: topics[key].name,
            detail: `${scope} · ${teaching(key, c.matched)}`,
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
    "Pause at the blue line. Compare the puck with the supporting skater’s trailing skate.",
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
  offside:
    "When the puck clears the line, is a supporting skate touching the line or neutral ice?",
  retrieval: "Track the first pass from the pickup to the receiver’s stick.",
  finish: "Trace the shot toward the posts. Is there a clear lane?",
  support:
    "Freeze before the first pass. Is the receiver clear of the checker’s stick?",
};

export function Advice({
  moment,
  practice,
}: {
  moment: Moment;
  practice?: (i: number, setup: string) => void;
}) {
  const { key, matched, goalie } = moment;
  const topic = topics[key];
  const opponent = topic.kind === "scout";
  const otherLook = opponent && !matched;
  const counter =
    opponent && matched && goalie ? goalieCounters[key] : undefined;
  const skaters = goalie && !counter && topic.kind !== "goalie";
  const drill = skaters ? undefined : drillFor(key, opponent && goalie);
  return (
    <>
      {otherLook ? (
        <>
          <h2>What changed?</h2>
          <p>{questions[key][2]}</p>
        </>
      ) : (
        <>
          <h2>
            {skaters
              ? "For our skaters"
              : opponent
                ? counter
                  ? "In net"
                  : "How to counter"
                : "Next time"}
          </h2>
          <p>{counter?.action ?? topic.action}</p>
          {!counter && topic.more && (
            <p className="hone-room__meta">{topic.more}</p>
          )}
        </>
      )}
      {practice && drill && !otherLook && (
        <Button onClick={() => practice(drill.i, drill.detail)}>
          {drill.x.title}
          <ArrowRight size={18} aria-hidden />
        </Button>
      )}
    </>
  );
}

/** What the film shows at a moment, and what to do about it next time. */
export function Decision({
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
  const { key, matched, decision, scope, hits, seen } = moment;
  const topic = topics[key];
  return (
    <div className="hone-question__answer">
      <strong>
        {scope} · {teaching(key, matched)}
      </strong>
      <p>
        {matched
          ? topic.observed
          : topic.kind === "scout"
            ? questions[key][1]
            : focus[key]}
      </p>
      <Button variant="primary" onClick={watch}>
        <Play aria-hidden />
        Watch play
      </Button>
      {freeze && (
        <Button onClick={freeze}>
          <Pause aria-hidden />
          Freeze at {replayClock(decision)}
        </Button>
      )}
      <p className="hone-room__meta">
        Seen in {hits} of {seen} reviewed {seen === 1 ? "play" : "plays"}
        {moment.unclear > 0 && ` · ${moment.unclear} unclear, excluded`}
        <br />
        {topic.denom}
      </p>
      <Advice moment={moment} practice={practice} />
    </div>
  );
}
