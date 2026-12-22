import { Button } from "../../../../packages/ui/src";
import type { ClipMarker, Metric } from "../../../../src/team/coaching/topics";
import { sameExposure, stamp } from "./clock";
import type { Window } from "./timeline";

// Ask for a visible comparison. These are prompts for the viewer, not
// claims that a particular pass, shot, turnover or whistle occurred.
export const questions: Record<Metric, readonly [string, string, string]> = {
  onTime: [
    "Which teammate is trying to stay onside?",
    "As the puck clears the line, is a supporting skate touching the line or neutral ice?",
    "Where can that skater take a pass?",
  ],
  touch: [
    "Where is the nearest opponent?",
    "Which way does the first touch go?",
    "Is the puck within reach on the next stride?",
  ],
  returning: [
    "Which opponent joins the rush late?",
    "Who has the shorter path to our net?",
    "Is our returning skater between that attacker and our net?",
  ],
  change: [
    "Who has the puck as our skater leaves?",
    "Who protects the middle during the change?",
    "Is there cover as the replacement steps on?",
  ],
  postSeal: [
    "Where is the puck relative to the goal line?",
    "Is there a gap between the near pad and the post?",
    "When does the goalie move off the post?",
  ],
  steer: [
    "Where is the blade as the puck arrives?",
    "Which way does the rebound leave the goalie?",
    "Does it get outside the slot before another touch?",
  ],
  goaliePass: [
    "Which teammate has a passing lane?",
    "Where does the goalie send the puck?",
    "Who has the first controlled touch?",
  ],
  scout16: [
    "Which way is the rim travelling?",
    "Does their goalie leave the crease to stop it?",
    "Which outlet opens behind the first forechecker?",
  ],
  scout17: [
    "Who can reach a loose puck in the middle?",
    "Where does the puck come off their goalie?",
    "Does it come back between the dots before another touch?",
  ],
  goalieSet: [
    "Which way is the puck moving?",
    "Is the goalie balanced and facing the puck at release?",
    "Which way does the goalie move after release?",
  ],
  hold: [
    "Who is between the puck and the goalie?",
    "Where does the puck hit the goalie?",
    "Does the goalie hold the puck or does it come loose?",
  ],
  reset: [
    "Which way does the rebound go?",
    "Which way does the goalie turn first?",
    "Did the goalie face the puck again before the second shot?",
  ],
  press1: [
    "Which side does their first skater take away?",
    "Where can we get past their first skater?",
    "Do we cross our blue line with control?",
  ],
  press2: [
    "Where is their second skater?",
    "Can we pass along the boards or through the middle?",
    "Do we cross our blue line with control?",
  ],
  ownClear: [
    "Is a short pass available?",
    "Where is the puck at release relative to the center red line?",
    "Is there a touch before the puck clears the far goal line?",
  ],
  offside: [
    "Which teammate is ahead of the puck?",
    "As the whole puck enters, is a supporting skate touching the line or neutral ice?",
    "Do all our attackers clear the zone together?",
  ],
  retrieval: [
    "Where is the nearest opponent coming from?",
    "Which passing lane is open at the pickup?",
    "Does our first pass reach a teammate?",
  ],
  finish: [
    "Is there a clear shooting lane?",
    "Where does the puck go at release?",
    "Do you see a save or the whole puck cross under the bar?",
  ],
  support: [
    "Where is the nearest opponent’s stick?",
    "Is the passing lane clear before the first pass?",
    "Can our receiver take the pass without a stick in the way?",
  ],
  scout0: [
    "Which side of their zone is under pressure?",
    "Where is their wing on the side away from the puck?",
    "Does their pass reach that wing?",
  ],
  scout1: [
    "Where is their puck carrier approaching our blue line?",
    "Do they enter between the dots and the boards?",
    "Which lane opens inside our zone?",
  ],
  scout2: [
    "Who is open near our blue line?",
    "Do they pass back from below the faceoff dot?",
    "Does the puck reach their defender?",
  ],
  scout3: [
    "Which way is their skater turning behind our net?",
    "Which post does the puck approach?",
    "Where does the puck come out?",
  ],
  scout4: [
    "Who reaches our skater with the puck first?",
    "Does their second skater block the pass to our center?",
    "Is the middle open?",
  ],
  scout5: [
    "How far back is their defender?",
    "Does their defender step toward our puck carrier?",
    "Is there room behind them along the boards?",
  ],
  scout6: [
    "Where is their forward away from the puck?",
    "Can we get between that forward and our net?",
    "Who touches the rebound first?",
  ],
  scout7: [
    "Who is open near their puck carrier?",
    "Is the puck in their half at release?",
    "Does it travel deep into our end?",
  ],
  scout8: [
    "Who closes on us along the boards?",
    "Does their other skater stay near our blue line?",
    "Which lane is open up ice?",
  ],
  scout9: [
    "Who comes back to help their defender?",
    "Does their center curl below the faceoff dot?",
    "Is the short pass to their center open?",
  ],
  scout10: [
    "Where is the teammate trailing their puck carrier?",
    "Does their carrier slow before our blue line?",
    "Does that teammate catch up before the puck enters?",
  ],
  scout11: [
    "Where is their wing on the side away from the puck?",
    "Does that wing cut in as the pass leaves?",
    "Does the pass cross the middle in front of our net?",
  ],
  scout12: [
    "Which defender is open near our blue line?",
    "Does their defender shoot on the first touch?",
    "Is the lane to our net open?",
  ],
  scout13: [
    "Who reaches the boards first?",
    "Do both opponents chase into the same corner?",
    "What space is left in the middle?",
  ],
  scout14: [
    "Where is their wing away from the puck?",
    "Does that wing take off as they win the puck?",
    "How far up ice has that wing gone?",
  ],
  scout15: [
    "Does their puck carrier slow near our blue line?",
    "Is either of their wing’s skates touching the line or neutral ice as the puck enters?",
    "Where is their wing once the whole puck is in?",
  ],
};

export type ReviewFrame = {
  print?: ClipMarker["print"];
  key: Metric;
  decision: number;
  sequence?: ClipMarker["sequence"];
};
export type Stops = { key: Metric; times: [number, number, number] };

export function reviewStops(
  evidence: (ReviewFrame & Window) | undefined,
  spans: Window[],
): Stops | undefined {
  if (!evidence?.sequence) return;
  const {
    key,
    start,
    end,
    decision,
    sequence: { before, after },
  } = evidence;
  // Never substitute the nearest playable frame if the reviewed footage
  // is missing or if a camera change left a gap between citations.
  if (
    [before, decision, after].every(Number.isFinite) &&
    start <= before &&
    before < decision &&
    decision < after &&
    after < end &&
    spans.some((s) => s.start <= before && after < s.end)
  )
    return { key, times: [before, decision, after] };
}

const labels = ["Before", "Decision", "After"] as const;

export function ReviewStops({
  stops,
  current,
  freeze,
}: {
  stops: Stops;
  current?: number;
  freeze: (seconds: number) => void;
}) {
  const { key, times } = stops;
  const digits = times.every(Number.isInteger)
    ? 0
    : ([1, 2, 3].find(
        (d) => new Set(times.map((t) => stamp(t, d))).size === 3,
      ) ?? 3);
  const selected = times.findIndex(
    (t) => current !== undefined && sameExposure(current, t),
  );
  const cue = selected < 0 ? 1 : selected;
  return (
    <div className="rp-stops">
      <fieldset aria-label="Freeze frames">
        {times.map((t, i) => (
          <Button
            key={t}
            aria-current={selected === i ? "step" : undefined}
            variant={selected === i ? "primary" : "secondary"}
            onClick={() => freeze(t)}
          >
            {labels[i]} <span className="rp-stamp">{stamp(t, digits)}</span>
          </Button>
        ))}
      </fieldset>
      <div className="rp-question" aria-live="polite" aria-atomic="true">
        {questions[key].map((line, i) => (
          <span key={line} aria-hidden={cue !== i}>
            {line}
          </span>
        ))}
      </div>
    </div>
  );
}
