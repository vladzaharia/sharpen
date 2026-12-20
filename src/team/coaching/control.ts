import { assignedNumbers } from "./identity";
import { printColor, validColor } from "./replay-print";
import type { Side } from "./topics";
import type { ControlSample, ReviewedClip } from "./video-api";

type Clock = {
  home: number;
  away: number;
  loose: number;
  contested: number;
  unknown: number;
  elapsed: number;
};
type PlayerClock = { id: string; clock: Clock; control: number };
export type ClipTimes = {
  id: string;
  home: string;
  away: string;
  side: Side | null;
  practice: boolean;
  clock: Clock;
  players: PlayerClock[];
};
const types = ["home", "away", "loose", "contested", "unknown"];
const skater = (num: number, session: boolean) =>
  Number.isSafeInteger(num) &&
  num >= 0 &&
  (session ? validColor(printColor(num)) : num < 100);
const ms = (n: number) => Math.round(n * 1000);

/** Only adjacent, corroborated observations can claim duration. Keep jersey
 * identity tied to the validated action in the same clip and on the same side. */
export function admittedSamples(
  clip: ReviewedClip,
  side: Side | null,
  known: Set<number>,
  session = false,
) {
  const samples = clip.samples;
  if (!Array.isArray(samples) || samples.length > 20 || clip.angle !== "rink")
    return [];
  let last = clip.start;
  const safe: ControlSample[] = [];
  for (const sample of samples) {
    if (
      !sample ||
      !Number.isFinite(sample.start) ||
      !Number.isFinite(sample.end) ||
      sample.start < last ||
      sample.end > clip.end ||
      ms(sample.end) <= ms(sample.start) ||
      ms(sample.end) - ms(sample.start) > 1200 ||
      !types.includes(sample.control)
    )
      return [];
    last = sample.end;
    const visible =
      side && Array.isArray(sample.visible) && sample.visible.length <= 5
        ? [
            ...new Set(
              sample.visible.filter((n) => skater(n, session) && known.has(n)),
            ),
          ]
        : [];
    const number =
      sample.control === side &&
      sample.number != null &&
      visible.includes(sample.number)
        ? sample.number
        : undefined;
    safe.push({
      start: sample.start,
      end: sample.end,
      control: sample.control,
      ...(visible.length && { visible }),
      ...(number !== undefined && { number }),
    });
  }
  return safe;
}

const zero = (): Clock => ({
  home: 0,
  away: 0,
  loose: 0,
  contested: 0,
  unknown: 0,
  elapsed: 0,
});
type Marker = { time: number; sample: ControlSample; add: boolean };
function increment(
  clock: Clock,
  kind: ControlSample["control"],
  duration: number,
) {
  clock[kind] += duration;
  clock.elapsed += duration;
}

// Use integer milliseconds for the union of all scored intervals. Overlapping
// angles never extend a possession. Disagreement consumes the interval as
// unknown. No time outside a reviewed interval enters the denominator.
export function combine(
  samples: ControlSample[],
  numbers: Map<number, string>,
  practice: boolean,
) {
  const edges: Marker[] = [];
  for (const sample of samples) {
    edges.push(
      { time: ms(sample.start), sample, add: true },
      { time: ms(sample.end), sample, add: false },
    );
  }
  const active = new Set<ControlSample>();
  const team = zero();
  const identities = new Map<string, PlayerClock>();
  let previous = 0;
  for (const { time, sample, add } of edges.sort((a, b) => a.time - b.time)) {
    const duration = time - previous;
    if (active.size && duration > 0) {
      const entries = [...active];
      const first = entries[0];
      if (first) {
        const control = entries.every((e) => e.control === first.control)
          ? first.control
          : "unknown";
        const number = entries.every((e) => e.number === first.number)
          ? first.number
          : undefined;
        if (!practice) increment(team, control, duration);
        for (const jersey of first.visible ?? []) {
          const id = numbers.get(jersey);
          if (!id || !entries.every((e) => e.visible?.includes(jersey)))
            continue;
          const person = identities.get(id) ?? {
            id,
            clock: zero(),
            control: 0,
          };
          increment(person.clock, practice ? "unknown" : control, duration);
          if (number === jersey && control !== "unknown")
            person.control += duration;
          identities.set(id, person);
        }
      }
    }
    if (add) active.add(sample);
    else active.delete(sample);
    previous = time;
  }
  return { clock: team, players: [...identities.values()] };
}

export function share(clock: Clock, side: Side) {
  const known = clock.home + clock.away;
  if (known < 60000 || clock.unknown * 5 > clock.elapsed) return;
  return {
    percent: (100 * clock[side]) / known,
    controlled: known,
    min: (100 * clock[side]) / (known + clock.unknown),
    max: (100 * (clock[side] + clock.unknown)) / (known + clock.unknown),
  };
}

type Source = {
  game: string;
  job: string;
  clip: string;
  samples: string | null;
  our_side: Side | null;
  home_name: string;
  away_name: string;
  kind: string;
  observed: number | null;
};

// A print is local to one recording. Check every visible player against
// that recording before letting an interval join the game clock.
function gameClock(
  sql: Pick<SqlStorage, "exec">,
  team: string,
  clips: Source[],
  person: string | undefined,
  staff: boolean,
): ClipTimes | undefined {
  const first = clips[0];
  if (!first) return;
  const practice = first.kind === "scrimmage" || first.kind === "practice";
  const owners = new Map<number, string>();
  const prints = new Map<string, number>();
  const jobs = new Map<string, Set<number>>();
  if (first.our_side) {
    for (const link of sql.exec<{
      job: string;
      number: number;
      person_id: string;
    }>(
      `${assignedNumbers()} AND j.team_id=? AND j.game_id=? AND n.goalie=0
        AND j.state='complete' AND j.active=1 AND n.job IN (SELECT value FROM json_each(?))`,
      team,
      first.game,
      JSON.stringify([...new Set(clips.map((c) => c.job))]),
    )) {
      // Validate both directions before restricting the output to the viewer.
      // A relink must never give their clock a different player's intervals.
      const owner = owners.get(link.number);
      const print = prints.get(link.person_id);
      if (
        (owner !== undefined && owner !== link.person_id) ||
        (print !== undefined && print !== link.number)
      )
        return;
      owners.set(link.number, link.person_id);
      prints.set(link.person_id, link.number);
      const keys = jobs.get(link.job) ?? new Set<number>();
      keys.add(link.number);
      jobs.set(link.job, keys);
    }
  }
  const own = person ? prints.get(person) : undefined;
  const samples: ControlSample[] = [];
  for (const row of clips) {
    if (row.our_side !== first.our_side || row.kind !== first.kind) return;
    const keys = jobs.get(row.job);
    // A private session has no team clock. Only the player's own authorized
    // recordings can corroborate or contradict their personal samples.
    if (
      !row.samples ||
      (practice && !staff && (own === undefined || !keys?.has(own)))
    )
      continue;
    const intervals = JSON.parse(row.samples) as ControlSample[];
    if (
      intervals.some(
        (s) =>
          (s.number != null && !keys?.has(s.number)) ||
          s.visible?.some((n) => !keys?.has(n)),
      )
    )
      continue;
    samples.push(...intervals);
  }
  const numbers = staff ? owners : new Map<number, string>();
  if (!staff && person && own !== undefined) numbers.set(own, person);
  const { clock, players } = combine(samples, numbers, practice);
  if (clock.home + clock.away > 0 || players.length)
    return {
      id: first.game,
      side: first.our_side,
      home: first.home_name,
      away: first.away_name,
      practice,
      clock,
      players,
    };
}

export function measuredGames(
  sql: Pick<SqlStorage, "exec">,
  team: string,
  rows: Source[],
  person: string | undefined,
  staff: boolean,
) {
  const groups = new Map<string, Map<string, Source>>();
  for (const row of rows) {
    if (!row.samples || row.observed === null || (!staff && !row.our_side))
      continue;
    const clips = groups.get(row.game) ?? new Map<string, Source>();
    if (!clips.size && groups.size >= 40) continue;
    clips.set(row.clip, row);
    groups.set(row.game, clips);
  }
  const result: ClipTimes[] = [];
  for (const clips of groups.values()) {
    const measured = gameClock(sql, team, [...clips.values()], person, staff);
    if (measured) result.push(measured);
  }
  return result;
}
