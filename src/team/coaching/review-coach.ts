import { filmClock } from "../film-facts";
import { timedShifts, zoneLean } from "../film-plan";
import { moved } from "./ratings-choice";
import { comparisonGames, count, lastly, roleOf } from "./reads";
import { reviewTotals } from "./review-summary";
import { skatingReview } from "./skating-review";
import {
  type EvidenceGame,
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "./topics";
import type { HoneData, Recap } from "./view";

type Note = { heading: string; text: string };
type Advice = {
  notes: Note[];
  next: string;
  drill: number;
  topic?: Metric;
  goalie: boolean;
};

// Describe what the camera could establish. An outcome is not a call by
// an official, a missed assignment or a verdict on the player's technique.
const observation: Partial<Record<Metric, (n: string) => string>> = {
  postSeal: (n) => `You closed the near post on ${n} tight approaches`,
  steer: (n) => `The puck left the slot on ${n} visible low rebounds`,
  goaliePass: (n) => `A teammate controlled ${n} of your visible outlets`,
  onTime: (n) =>
    `You waited for the puck to cross the blue line on ${n} entries`,
  offside: (n) => `You appeared to cross ahead of the puck on ${n} entries`,
  touch: (n) => `You kept ${n} wall passes close on your first touch`,
  returning: (n) =>
    `You got between the late attacker and the net on ${n} backchecks`,
  change: (n) => `Your line had cover on ${n} changes`,
  press1: (n) =>
    `Your unit broke out under control on ${n} attempts against one forechecker`,
  press2: (n) =>
    `Your unit broke out under control on ${n} attempts against two forecheckers`,
  ownClear: (n) =>
    `The puck went untouched past the far goal line on ${n} long clears`,
  retrieval: (n) =>
    `Your first pass found a teammate on ${n} retrievals under pressure`,
  finish: (n) => `You put ${n} shots on target`,
  support: (n) =>
    `You gave the puck carrier a clear passing lane on ${n} retrievals`,
  goalieSet: (n) =>
    `When you had time to get square, you were set for ${n} shots`,
  hold: (n) => `You held ${n} reachable shots without a loose rebound`,
  reset: (n) =>
    `You found your angle on ${n} second shots with time to recover`,
};

// One question gives the player something concrete to look for on replay.
const check: Partial<Record<Metric, string>> = {
  postSeal:
    "When the puck reaches the goal line, can you see daylight between pad and post?",
  steer:
    "Where is your stick at first contact, and does the rebound clear the slot?",
  goaliePass: "Which blade was open when you started your pass?",
  scout16: "Where is their goalie when the puck reaches the end boards?",
  scout17: "Where is the second attacker when the rebound comes loose?",
  onTime:
    "When the carrier slows at the line, can you stay in stride without crossing early?",
  offside: "Where are your skates as the puck reaches the line?",
  touch: "Can you see the inside lane before the pass reaches the wall?",
  returning: "When you turn back, can you see the late attacker and the puck?",
  change: "As the first skater heads off, who has the middle?",
  press1: "Does the forechecker give you the middle or force you wide?",
  press2: "When the second forechecker arrives, where is the spare stick?",
  ownClear: "Is there a short pass before you send the puck down the ice?",
  retrieval: "Which outlet is still open when you get to the puck?",
  finish: "Is there a lane to the net when the pass reaches your blade?",
  support: "Can your teammate see your blade past the forechecker’s stick?",
  goalieSet:
    "On a pass across the slot, are your feet still moving at release?",
  hold: "Where does the puck go after first contact?",
  reset: "On a rebound, do your eyes find the puck before your feet move?",
};

function sum(games: EvidenceGame[]) {
  return games.reduce(
    (a, g) => ({
      hits: a.hits + g.hits,
      seen: a.seen + g.seen,
      unclear: a.unclear + g.unclear,
    }),
    { hits: 0, seen: 0, unclear: 0 },
  );
}

type Read = {
  key: Metric;
  goalie: boolean;
  session: string;
  good: boolean;
  priority: number;
  note: Note;
};
function read(f: Finding): Read | undefined {
  const describe = observation[f.key];
  if (!describe || !f.seen) return;
  const ids = new Set<string>();
  const games = comparisonGames(f)
    .filter((g) => {
      if (!(g.seen || g.unclear) || ids.has(g.id)) return false;
      ids.add(g.id);
      return true;
    })
    .sort((a, b) => b.at - a.at);
  const classified = games.filter((g) => g.seen > 0);
  const latest = classified[0];
  if (!latest) return;
  const session = latest.session ?? "game";
  const goalie = roleOf(f) === "goalie";
  const risk = isRisk(f.key);
  const base = { key: f.key, goalie, session };
  const question = check[f.key];
  const total = sum(games);
  if (total.seen === 1 && question)
    return {
      ...base,
      priority: 0,
      good: false,
      note: { heading: topics[f.key].name, text: question },
    };
  const missed = (g: Pick<EvidenceGame, "hits" | "seen">) =>
    risk ? g.hits : g.seen - g.hits;
  const recurring = classified.filter((g) => missed(g) > 0).length >= 2;
  const good =
    classified.filter((g) => missed(g) < g.seen).length >= 2 &&
    total.seen >= 6 &&
    (total.seen - missed(total)) / (total.seen + total.unclear) >= 0.75;
  const scope =
    classified.length === 1
      ? `in the reviewed ${session}`
      : `across ${classified.length} ${session}s`;
  return {
    ...base,
    priority: good || recurring ? 1 : 0,
    good,
    note: {
      heading: good
        ? "What’s working"
        : recurring
          ? "What to watch"
          : goalie
            ? "In net"
            : "On the ice",
      text: `${describe(count(total))} ${scope}.${!good && question ? ` ${question}` : ""}`,
    },
  };
}

function decisions(
  findings: Finding[],
  rate?: HoneData["rate"],
): Advice | undefined {
  const later = lastly(rate?.last.topics);
  const liked = (r: Read) => Number(!!rate?.first.topics.includes(r.key));
  const reads = moved(
    findings
      .map(read)
      .filter((r) => !!r)
      .sort(
        (a, b) => later(a, b) || b.priority - a.priority || liked(b) - liked(a),
      ),
    (r) => r.key,
    rate?.order?.topics,
    (r) => !!rate?.last.topics.includes(r.key) || !!liked(r),
  );
  const lead = reads[0];
  if (!lead) return;
  const other = reads.find(
    (r) =>
      r.good !== lead.good &&
      later(r, lead) === 0 &&
      r.priority > 0 &&
      r.goalie === lead.goalie &&
      r.session === lead.session,
  );
  const pair = other
    ? [lead, other].sort((a, b) => Number(b.good) - Number(a.good))
    : [lead];
  const focus = pair.at(-1) ?? lead;
  const { action, drill } = topics[focus.key];
  return {
    notes: pair.map((r) => r.note),
    next: action,
    drill,
    topic: focus.key,
    goalie: focus.goalie,
  };
}

type Group = ReturnType<typeof reviewTotals>[number];

function pace(rows: Recap[]) {
  return filmClock(
    rows.reduce((s, r) => s + r.seconds, 0) /
      rows.reduce((s, r) => s + r.shifts, 0),
  );
}

function fromFilm({
  rows,
  games,
  unit,
  goalie,
  ice,
}: Group): Advice | undefined {
  const latest = rows[0];
  if (!latest) return;
  const { plan, drill } = latest;
  if (games === 1)
    return {
      notes: [
        { heading: goalie ? "In net" : "On the ice", text: plan.strength },
      ],
      next: plan.during,
      drill,
      goalie,
    };
  const scope = `${games} ${unit}s`;
  if (goalie)
    return {
      notes: [
        {
          heading: "In net",
          text: `You played ${ice} in net across ${scope}. ${plan.after}`,
        },
      ],
      next: plan.during,
      drill,
      goalie,
    };

  const notes: Note[] = [];
  const timed = rows.filter(timedShifts);
  const side = zoneLean(latest);
  const same = side && rows.filter((r) => zoneLean(r) === side).length;
  if (same && same >= 2 && same * 2 > games) {
    const where =
      side === "defensive" ? "your end than theirs" : "their end than yours";
    const inWhat =
      same === games
        ? games === 2
          ? `both ${unit}s`
          : `all ${scope}`
        : `${same} of ${scope}`;
    notes.push({
      heading: side === "defensive" ? "Breaking out" : "After the pass",
      text: `In ${inWhat}, you spent more tracked time in ${where}. ${plan.after}`,
    });
  } else {
    const context =
      timed.length === games
        ? `Your shifts averaged ${pace(timed)} across ${scope}.`
        : `You played ${ice} across ${scope}.`;
    notes.push({ heading: "On the ice", text: `${context} ${plan.after}` });
  }
  return { notes, next: plan.during, drill, goalie };
}

export function overallReview(
  findings: Finding[],
  reviews: Recap[],
  viewer?: { data: HoneData; staff: boolean },
) {
  const groups = reviewTotals(reviews);
  const recent = groups[0];
  const graded = decisions(findings, viewer?.data.rate);
  const skating =
    !graded && viewer && recent?.unit === "scrimmage" && !recent.goalie
      ? skatingReview(viewer, recent.rows)
      : undefined;
  const advice: Advice | undefined =
    graded ??
    (skating
      ? {
          notes: [
            { heading: skating.cue.title, text: skating.summary },
            { heading: "What to watch", text: skating.cue.question },
          ],
          goalie: false,
          next: skating.cue.next,
          drill: skating.cue.drill,
        }
      : recent && fromFilm(recent));
  return { advice, groups, skating };
}
