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
const skater = (num: number) =>
  Number.isSafeInteger(num) && num >= 0 && num < 100;
const ms = (n: number) => Math.round(n * 1000);

/** Only adjacent, corroborated observations can claim duration. Keep jersey
 * identity tied to the validated action in the same clip and on the same side. */
export function admittedSamples(
  clip: ReviewedClip,
  side: Side | null,
  known: Set<number>,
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
        ? [...new Set(sample.visible.filter((n) => skater(n) && known.has(n)))]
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
  for (const [id, clips] of groups) {
    const list = [...clips.values()];
    const first = list[0];
    if (!first) continue;
    const practice = first.kind === "scrimmage" || first.kind === "practice";
    const numbers = new Map<number, string>();
    if (first.our_side && (person || staff)) {
      const links = sql
        .exec<{ number: number; person_id: string }>(
          `SELECT n.number,n.person_id FROM hone_numbers n
        JOIN hone_jobs j ON j.id=n.job JOIN people p ON p.id=n.person_id
        WHERE n.job=? AND j.team_id=? AND n.disputed=0 AND n.goalie=0 AND p.merged_into IS NULL
        AND (? OR n.person_id=?)`,
          first.job,
          team,
          Number(staff),
          person ?? null,
        )
        .toArray();
      for (const n of links) numbers.set(n.number, n.person_id);
    }
    const samples = list.flatMap((r) =>
      r.samples && (r.job === first.job || !first.our_side)
        ? (JSON.parse(r.samples) as ControlSample[])
        : [],
    );
    const { clock, players } = combine(samples, numbers, practice);
    if (clock.home + clock.away > 0 || players.length)
      result.push({
        id,
        side: first.our_side,
        home: first.home_name,
        away: first.away_name,
        practice,
        clock,
        players,
      });
  }
  return result;
}
