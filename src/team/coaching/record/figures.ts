// From stored sums to a number with its range, for one game or many. grant.ts says who may see it.
import { namesOf } from "../../../people/facts";
import { seasonClause } from "../../reliability";
import { currentSeason } from "../../stats";
import { teamMemberIds } from "../../whos-in";
import { assignedNumbers } from "../identity";
import { printColor, printNumber } from "../replay-print";
import { recordHead, recordPart } from "./feet";
import {
  type Clock,
  type Head,
  type PathRow,
  RATE,
  type Shift,
  type Stat,
  type StatList,
  type Tally,
} from "./form";
import {
  countedFor,
  figuresOf,
  granted,
  grantStands,
  isGame,
  isPractice,
  onRows,
  type RecordGrant,
  recordGrant,
  sidedRows,
} from "./grant";
import { openRecord } from "./judge";
import { madeIn, OtherMaking, sameMaking } from "./making";
import type { Places } from "./places";
import type { SideOf } from "./scout";
import list from "./stats.json" with { type: "json" };
import { storedTally } from "./store";
import {
  between,
  countLuck,
  type Game,
  pull,
  shareLuck,
  spread,
} from "./usual";

export type Figure = {
  id: string;
  value: number | null;
  /** 80 of 100. */
  low: number | null;
  high: number | null;
  chances: number;
  seen: number;
  /** How sure it is who this was, of 100. */
  sure: number;
  games: number;
  /** His own games weigh half: only then is the value pulled toward the usual and given a range. */
  level: boolean;
  why?: "few" | "unseen";
};
/** Whose figures: the team's, or those of one sweater or two, by number and color in a film and by person over a season. */
type About = { who: string[] } | "team";
/** One number as the replay page reads it. */
export type Shown = {
  id: string;
  name: string;
  unit: string;
  /** The speeds, in mph, that part the shares of time at each speed. */
  bounds?: number[];
  /** Several only where one stat is several numbers of one kind. */
  value: number | number[] | null;
  low: number | null;
  high: number | null;
  why?: "few" | "unseen";
  /** Film seconds: the shifts that make the number. */
  moments?: [from: number, to: number][];
  /** The teammate's sweater number. */
  with?: number;
  /** The teammate, as the roster names them. */
  mate?: string;
};
export type FiguresAnswer = { about: "player" | "team"; figures: Shown[] };
/** `games`: the films the figures stand on. */
export type SeasonAnswer = FiguresAnswer & { games: number };

const maxGames = 60;
/** Fewer of ours than this and there is no usual: it would tell of the others. */
const fewest = 5;

type Sweater = { ids: number[]; sure: number; number?: number };
const theTeam: Sweater = { ids: [0], sure: 100 };
/** One game as it is read now: everybody of ours in it, and of them those the viewer may see. */
type Film = {
  parts: Head["parts"];
  shifts: Map<number, Shift>;
  ours: Map<string, Sweater>;
  mine: Map<string, Sweater>;
  periods: Clock["periods"] | undefined;
  tally: ReturnType<typeof indexed> | undefined;
  /** What the counts and shifts gave, held instead of them. */
  kept?: Kept;
  worn: ReturnType<typeof wearers>;
  practice?: boolean;
  /** A season goes by the steps alone: a middle rest told to the second would be one teammate's exact time. */
  bySteps?: true;
};
/** What one game gives for one number. `under`: the second sum of a ratio. */
type Counted = {
  top: number;
  bottom: number;
  under?: [top: number, bottom: number];
  counts?: number[];
  /** The rests themselves, in seconds. */
  values?: number[];
  x?: number;
};
type One = Counted & { sure: number };
type Kept = Map<string, Counted | undefined>;
const keptAs = (stat: Stat, i: number, who: Sweater[]) =>
  `${stat.id}/${i}/${who.map((w) => w.ids).join("/")}`;

type Sql = Parameters<typeof recordGrant>[0];
type Viewer = Parameters<typeof recordGrant>[1];

const add = (all: number[]) => all.reduce((a, x) => a + x, 0);
const goodOf = <T>(all: (T | undefined)[]) =>
  all.filter((x): x is T => x !== undefined);

/** The rows of each sum by shift: a film's counts are read through once, however many numbers ask. */
function bySum<R extends [number, number, number, ...unknown[]]>(rows: R[]) {
  const sums = new Map<number, Map<number, R[]>>();
  for (const row of rows) {
    const [shift, , key] = row;
    const shifts = sums.get(key) ?? new Map<number, R[]>();
    sums.set(key, shifts);
    const some = shifts.get(shift);
    if (some) some.push(row);
    else shifts.set(shift, [row]);
  }
  return sums;
}
const indexed = ({ keys, rows, bins }: Tally) => ({
  keys,
  rows: bySum(rows),
  bins: bySum(bins),
});

/** "ready" counted under 3 ft/s, before "play" was summed, is not added to what is
 * counted under 4 since. */
function sameRule(tally: Tally): Tally {
  if (tally.keys.includes("play")) return tally;
  const ready = tally.keys.indexOf("ready");
  const rest = <R extends unknown[]>(rows: R[]) =>
    rows.filter((r) => r[2] !== ready);
  return { ...tally, rows: rest(tally.rows), bins: rest(tally.bins) };
}

/** Everybody surely in a numbered sweater in one game, and everybody noted for one. */
function noted(sql: Sql, id: string) {
  const of = (query: string) =>
    sql
      .exec<{ number: number; person_id: string }>(
        `${query} ORDER BY 1,2`,
        id.slice(5),
      )
      .toArray();
  return {
    sure: of(
      `SELECT v.number,v.person_id FROM (${assignedNumbers()}) v WHERE v.job=?`,
    ),
    all: of(
      "SELECT number+100*color AS number,person_id FROM hone_numbers WHERE job=?",
    ),
  };
}

/**
 * Who wears a sweater in one game: the present members of the team, and the one person whose alone it is.
 * Everybody noted for it counts there, also who has left or is in doubt: what they skated is nobody else's.
 */
function wearers(sql: Sql, a: Viewer, id: string) {
  const members = new Set(teamMemberIds(sql, a.teamId));
  const { sure, all } = noted(sql, id);
  return (number: number, color: number) => {
    const of = (rows: typeof sure) =>
      rows
        .filter(
          (v) =>
            printNumber(v.number) === number &&
            [0, color].includes(printColor(v.number)),
        )
        .map((v) => v.person_id);
    const present = [...new Set(of(sure))].filter((one) => members.has(one));
    const alone = new Set([...of(sure), ...of(all)]).size === 1;
    return { present, alone: alone ? present[0] : undefined };
  };
}

async function files(sql: Sql, bucket: R2Bucket, viewer: Viewer, id: string) {
  const loc = granted(sql, viewer, id);
  if (!loc) return;
  const prefix = madeIn(loc);
  const head = await recordHead(bucket, prefix);
  if (!head) return;
  const own = countedFor(sql, id);
  const [shifts, paths, tally, clock] = await Promise.all([
    recordPart(bucket, prefix, head, "shifts"),
    recordPart(bucket, prefix, head, "paths"),
    storedTally(bucket, prefix, head, own),
    head.parts.clock ? recordPart(bucket, prefix, head, "clock") : undefined,
  ]);
  if (!shifts || !paths) return;
  return {
    id,
    prefix,
    head,
    own,
    shifts: shifts as Shift[],
    paths: paths as PathRow[],
    tally,
    clock: clock as Clock | undefined,
  };
}

/** The viewer's grant is asked here, after every read, so what was forgotten in between is closed. */
function film(
  sql: Sql,
  viewer: Viewer,
  {
    id,
    prefix,
    head,
    own,
    shifts,
    paths,
    tally,
    clock,
  }: NonNullable<Awaited<ReturnType<typeof files>>>,
): Film | undefined {
  const grant = recordGrant(sql, viewer, id);
  if (grant?.prefix !== prefix) return;
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const onPath = new Map<number, ReturnType<typeof sidedRows>>();
  for (const row of sidedRows(grant, head.sides, paths))
    onPath.set(row[0], [...(onPath.get(row[0]) ?? []), row]);
  const read = (some: RecordGrant["figures"], taps?: RecordGrant["taps"]) => {
    const { sweaters } = figuresOf(
      { ...grant, figures: some, taps },
      openRecord(head, {}),
      shifts,
      head.sides,
      paths,
    );
    const all = new Map<string, Sweater>();
    for (const { number, color, shifts: ids } of sweaters) {
      const met = ids.flatMap((shift) =>
        (byId.get(shift)?.parts ?? []).flatMap(([path, a, b]) =>
          (onPath.get(path) ?? []).filter((r) => a <= r[6] && r[5] <= b),
        ),
      );
      // Without a reading the number is by the player's own answer.
      all.set(`${number}/${color}`, {
        ids,
        sure: met.length ? add(met.map((r) => r[4])) / met.length : 100,
      });
    }
    return all;
  };
  try {
    // The team's are by the readings alone: what a viewer says is about their own sweater and nobody else's.
    const ours = read(grant.ours);
    let mine = ours;
    if (!viewer.staff) mine = read(grant.figures, grant.taps);
    // Staff are given the same, so it is read once, with their own sweaters put over it.
    else if (grant.taps) {
      mine = new Map(ours);
      for (const key of read(grant.own).keys()) mine.delete(key);
      for (const [key, value] of read(grant.own, grant.taps))
        mine.set(key, value);
    }
    return {
      parts: head.parts,
      shifts: byId,
      ours,
      mine,
      periods: clock?.periods,
      practice: isPractice(sql, id),
      // Nor are the counts of a side that was corrected while they were read.
      tally:
        tally?.list === list.version && countedFor(sql, id) === own
          ? indexed(sameRule(tally))
          : undefined,
      worn: wearers(sql, viewer, id),
    };
  } catch {
    return;
  }
}

/** Whose shifts are asked about in one game. Nothing: not there, or not the viewer's to see. */
function subject(game: Film, about: About): Sweater[] | undefined {
  if (about === "team") return [theTeam];
  const { who } = about;
  // Two are open to those two, and to who sees all of ours.
  if (!who.some((k) => game.mine.has(k)) || new Set(who).size < who.length)
    return;
  // The first is whom it is about, who is read with their own answers if it is the viewer.
  const found = goodOf(
    who.map((k, i) => (i ? undefined : game.mine.get(k)) ?? game.ours.get(k)),
  );
  return found.length === who.length ? found : undefined;
}

/** A season goes by person: both colors and a changed number are one player's, and in one game their shifts are one. */
function byPerson(game: Film): Film {
  const keyed = (sweaters: Film["ours"]) => {
    const all: Film["ours"] = new Map();
    for (const [key, { ids, sure }] of sweaters) {
      const [number, color] = key.split("/").map(Number) as [number, number];
      // Two people in one sweater are neither of them, also when one has left.
      const who = game.worn(number, color).alone ?? `#${number}`;
      const had = all.get(who) ?? { ids: [], sure: 0 };
      const n = had.ids.length + ids.length;
      all.set(who, {
        ids: [...had.ids, ...ids],
        sure: (had.sure * had.ids.length + sure * ids.length) / n,
        number,
      });
    }
    return all;
  };
  const [ours, mine] = [keyed(game.ours), keyed(game.mine)];
  return { ...game, ours, mine, bySteps: true };
}

/** The middle of what lies in 16 steps. */
export function middle(counts: number[], steps: number[]) {
  const half = add(counts) / 2;
  let below = 0;
  for (const [i, n] of counts.entries()) {
    const from = steps[i] as number;
    if (n && below + n >= half)
      return from + (((steps[i + 1] ?? from) - from) * (half - below)) / n;
    below += n;
  }
  return 0;
}

/** His shifts in film order. With a clock, one that touches no period (the warm-up) is none. */
const shiftsOf = (game: Film, { ids }: Sweater) =>
  goodOf(ids.map((id) => game.shifts.get(id)))
    .filter(
      (s) =>
        !game.periods ||
        game.periods.some((p) => s.on <= p.to && s.off >= p.from),
    )
    .sort((a, b) => a.on - b.on);

/** What is read from the shifts once it is known whose they are. */
function fromShifts(
  game: Film,
  [first, second]: Sweater[],
  stat: Stat,
): Counted | undefined {
  const own = shiftsOf(game, first as Sweater);
  if (stat.about === "pair") {
    if (!second) return;
    const other = shiftsOf(game, second);
    const together = add(
      own.flatMap((a) =>
        other.map((b) =>
          Math.max(0, Math.min(a.off, b.off) - Math.max(a.on, b.on)),
        ),
      ),
    );
    return { top: together / RATE, bottom: own.length + other.length };
  }
  const rests = own
    .slice(1)
    .map((s, i) => (s.on - (own[i] as Shift).off) / RATE);
  if (stat.kind === "count") {
    const short = stat.limits.rest_s as number;
    return { top: rests.filter((r) => r < short).length, bottom: own.length };
  }
  const steps = stat.steps as number[];
  const counts = steps.map(
    (from, i) =>
      rests.filter((r) => r >= from && r < (steps[i + 1] ?? Infinity)).length,
  );
  return {
    ...{ top: rests.length, bottom: rests.length, counts },
    ...(!game.bySteps && { values: rests }),
  };
}

/** What one game gives the `i`th number of a stat. Nothing: no chance to tell it. */
function counted(
  game: Film,
  who: Sweater[],
  stat: Stat,
  i: number,
): Counted | undefined {
  if (game.kept) return game.kept.get(keptAs(stat, i, who));
  if (!stat.needs.every((name) => game.parts[name])) return;
  let out: Counted | undefined;
  if (!stat.sums.length) out = fromShifts(game, who, stat);
  else {
    const { tally } = game;
    if (!tally) return;
    const ids = new Set(who[0]?.ids);
    const of = <R extends [number, number, number, ...unknown[]]>(
      sums: Map<number, Map<number, R[]>>,
      sum: string | undefined,
      period?: number,
    ) => {
      const shifts = sums.get(tally.keys.indexOf(sum ?? ""));
      return [...ids]
        .flatMap((id) => shifts?.get(id) ?? [])
        .filter((r) => period === undefined || r[1] === period);
    };
    const total = (rows: Tally["rows"]): [number, number] => [
      add(rows.map((r) => r[3])),
      add(rows.map((r) => r[4])),
    ];
    if (stat.kind === "ratio") {
      // One sum against another, or one sum in two periods.
      const { period, against } = stat.limits;
      let over = of(tally.rows, stat.sums[0], period);
      let other = of(tally.rows, stat.sums[1], against);
      // Two sums of one shift: a shift with only one says nothing of the change within it.
      if (stat.sums[0] !== stat.sums[1]) {
        const having = (rows: Tally["rows"]) =>
          new Set(rows.filter((r) => r[4]).map((r) => r[0]));
        const [first, second] = [having(over), having(other)];
        over = over.filter((r) => second.has(r[0]));
        other = other.filter((r) => first.has(r[0]));
      }
      const under = total(other);
      const [top, bottom] = total(over);
      const long = stat.limits.shifts;
      if (long && over.filter((r) => r[4]).length < long) return;
      if (under[0] && under[1]) out = { top, bottom, under };
    } else if (stat.kind === "middle") {
      const counts = new Array<number>(16).fill(0);
      for (const r of of(tally.bins, stat.sums[i]))
        for (const [step, n] of r[3].entries())
          counts[step] = (counts[step] as number) + n;
      const n = add(counts);
      out = { top: n, bottom: n, counts };
    } else if (stat.kind === "best") {
      const best = of(tally.rows, stat.sums[i])
        .map((r) => r[3])
        .sort((a, b) => b - a);
      const x = best[(stat.limits.best as number) - 1];
      // Tenths of a foot a second.
      if (x !== undefined) out = { top: x, bottom: best.length, x: x / 10 };
    } else {
      const [top, bottom] = total(of(tally.rows, stat.sums[i]));
      out = { top, bottom };
    }
  }
  if (!out?.bottom) return;
  out.x ??= plain(stat, [out]);
  return out;
}

const median = (all: number[]) => {
  const sorted = [...all].sort((a, b) => a - b);
  const half = (sorted.length - 1) / 2;
  return (
    ((sorted[Math.floor(half)] as number) +
      (sorted[Math.ceil(half)] as number)) /
    2
  );
};

/** The number of these games added together, as counted. */
function plain(stat: Stat, games: Counted[]): number {
  const top = add(games.map((g) => g.top));
  const bottom = add(games.map((g) => g.bottom));
  switch (stat.kind) {
    case "share":
      return top / bottom;
    // Tenths of a foot a second to feet a minute.
    case "mean":
      return (top / bottom) * 6;
    case "ratio": {
      const under = (j: 0 | 1) => add(games.map((g) => g.under?.[j] ?? 0));
      return top / bottom / (under(0) / under(1));
    }
    case "middle": {
      // One film's rests are all at hand: the exact middle one. A season has only the steps.
      const exact = games.flatMap((g) => g.values ?? []);
      if (exact.length) return median(exact);
      return middle(
        Array.from({ length: 16 }, (_, i) =>
          add(games.map((g) => g.counts?.[i] ?? 0)),
        ),
        stat.steps as number[],
      );
    }
    case "best":
      return add(games.map((g) => g.x as number)) / games.length;
    case "count": {
      // A rate over time on the ice, or a total.
      const per = stat.limits.per_s;
      return per ? (top / bottom) * per * RATE : top;
    }
  }
}

/** Each game's value and luck. Nothing: some game cannot be weighed. */
function weighed(
  stat: Stat,
  games: Counted[],
  usual: number,
  others: Counted[][],
): Game[] | undefined {
  const per = stat.limits.per_s;
  const pooled =
    stat.kind === "share" || per
      ? undefined
      : between(others.map((o) => o.map((g) => g.x as number)));
  const luck = (g: Counted) => {
    if (stat.kind === "share") return shareLuck(usual, g.bottom);
    if (!per) return pooled;
    // Never a luck of nothing: at least one in the game's own time.
    const e = g.bottom / (per * RATE);
    return countLuck(Math.max(usual, 1 / e), e);
  };
  const out = games.map((g) => ({ x: g.x as number, v: luck(g) }));
  return out.every((g) => g.v) ? (out as Game[]) : undefined;
}

const nothing = (id: string): Figure => ({
  ...{ id, value: null, low: null, high: null },
  ...{ chances: 0, seen: 0, sure: 0, games: 0, level: false, why: "unseen" },
});

function figure(stat: Stat, i: number, games: Film[], about: About): Figure {
  const mine: One[] = games.flatMap((game) => {
    const who = subject(game, about);
    const one = who && counted(game, who, stat, i);
    return one
      ? [{ ...one, sure: add(who.map((w) => w.sure)) / who.length }]
      : [];
  });
  if (!mine.length) return nothing(stat.id);
  const base: Figure = {
    ...nothing(stat.id),
    chances: add(mine.map((g) => Math.min(g.bottom, g.under?.[1] ?? Infinity))),
    seen: add(mine.map((g) => g.top)),
    sure: Math.round(add(mine.map((g) => g.sure)) / mine.length),
    games: mine.length,
  };
  if (base.chances < stat.least) return { ...base, why: "few" };
  delete base.why;
  const value = plain(stat, mine);
  const out = { ...base, value };
  // Totals say what was seen: without a measured share of what is found there is no range.
  if (stat.kind === "count" && !stat.limits.per_s) return out;
  const top = stat.kind === "share" ? 1 : Infinity;
  const ranged = (at: number, half: number): Figure => ({
    ...base,
    value: at,
    low: Math.max(0, at - half),
    high: Math.min(top, at + half),
    level: true,
  });
  const start = (usual: number) =>
    stat.kind === "share" || stat.kind === "ratio"
      ? stat.spread
      : stat.spread * usual;
  // Everybody of ours in these games, one list of games a sweater.
  const sweaters = new Map<string, Counted[]>();
  if (about !== "team")
    for (const game of games)
      for (const [key, who] of game.ours) {
        const one = counted(game, [who], stat, i);
        if (!one) continue;
        const some = sweaters.get(key) ?? [];
        sweaters.set(key, some);
        some.push(one);
      }
  const all = [...sweaters.values()];
  // The team and a goalie are pulled toward nobody: their own games say how wide.
  if (about === "team" || stat.about === "goalie") {
    const own = weighed(stat, mine, value, about === "team" ? [mine] : all);
    if (!own) return out;
    const alone = pull(own, 0, Infinity);
    const half = alone.high - alone.value;
    if (about === "team") return ranged(value, half);
    return pull(own, value, start(value)).own >= 0.5
      ? ranged(value, 1.5 * half)
      : out;
  }
  if (all.length < fewest) return out;
  const usual = plain(stat, all.flat());
  const own = weighed(stat, mine, usual, all);
  if (!own) return out;
  const players = goodOf(all.map((g) => weighed(stat, g, usual, all)));
  const found = pull(own, usual, spread(start(usual), players));
  return found.own >= 0.5 ? ranged(found.value, found.high - found.value) : out;
}

/** How many numbers a stat answers. */
const several = (stat: Stat) =>
  stat.kind === "ratio" ? 1 : stat.sums.length || 1;

/** The numbers a player is taken to the film for. */
const told = new Set([
  ..."shift late long third still crowd sprints top double".split(" "),
]);

/** At most three stretches of his own shifts that make the number, in film seconds and film order. */
function moments(
  game: Film,
  his: Sweater,
  stat: Stat,
): [from: number, to: number][] {
  const own = shiftsOf(game, his);
  const of = (ids: number[], limits?: Stat["limits"]) =>
    counted(
      game,
      [{ ids, sure: his.sure }],
      { ...stat, limits: { ...stat.limits, ...limits } },
      0,
    );
  // How hard one shift pulls the number. Nothing or less: it is not one that makes it.
  const weight = (s: Shift) => {
    if (stat.kind === "ratio") {
      const all = of(his.ids, { shifts: 0 });
      const without = of(
        his.ids.filter((id) => id !== s.id),
        { shifts: 0 },
      );
      if (!all || !without) return 0;
      const value = plain(stat, [all]);
      return (plain(stat, [without]) - value) * (value <= 1 ? 1 : -1);
    }
    const one = of([s.id], stat.kind === "best" ? { best: 1 } : undefined);
    if (!one) return 0;
    if (stat.kind === "middle") return s.off - s.on;
    if (stat.kind === "best") return one.x as number;
    if (stat.kind === "count") return one.top;
    const all = of(his.ids);
    return all ? one.top - plain(stat, [all]) * one.bottom : 0;
  };
  const spans =
    stat.id === "double"
      ? own.slice(1).map((s, i) => {
          const last = own[i] as Shift;
          const short = (stat.limits.rest_s as number) * RATE;
          return [last.on, s.off, short - (s.on - last.off)] as const;
        })
      : own.map((s) => [s.on, s.off, weight(s)] as const);
  return spans
    .filter(([, , w]) => w > 0)
    .sort((a, b) => b[2] - a[2])
    .slice(0, 3)
    .sort((a, b) => a[0] - b[0])
    .map(([on, off]) => [on / RATE, off / RATE]);
}

const shown = (
  { id, name, unit }: Stat,
  { value, low, high, why }: Omit<Shown, "id" | "name" | "unit">,
): Shown => ({
  ...{ id, name, unit, value, low, high },
  ...(why && { why }),
});

/** Parts of one whole, as seen and pulled toward nobody, in whole percent that add up to 100. */
function wholes(parts: Figure[]) {
  const seen = parts.map((f) => f.seen / f.chances);
  const all = add(seen);
  if (!all) return seen;
  const exact = seen.map((x) => (x / all) * 100);
  const out = exact.map(Math.floor);
  // What rounding down left over goes to the largest remainders.
  const most = exact
    .map((x, i) => [x - (out[i] as number), i] as const)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of most.slice(0, 100 - add(out)))
    out[i] = (out[i] as number) + 1;
  return out.map((x) => x / 100);
}

const mph = (feet: number) => Math.round((feet * 3600) / 5280);

/** Time on the ice with each teammate, the five longest. */
function together(
  sql: Sql,
  games: Film[],
  stat: Stat,
  me: string,
  /** By sweater key: the number shown, and the person where it is one's. */
  mates: Map<string, { number: number; person: string | undefined }>,
): Shown[] {
  const rows = [...mates]
    .filter(([key]) => key !== me)
    .map(([key, { number, person }]) => ({
      ...shown(stat, figure(stat, 0, games, { who: [me, key] })),
      with: number,
      person,
    }))
    .filter((one) => one.value)
    .sort(
      (a, b) => (b.value as number) - (a.value as number) || a.with - b.with,
    )
    .slice(0, 5);
  const names = namesOf(
    sql,
    rows.flatMap((row) => row.person ?? []),
  );
  return rows.map(({ person, ...row }) => {
    const mate = names.get(person ?? "");
    return { ...row, ...(mate && { mate }) };
  });
}

/** The page's numbers of these games. `pair`: the teammates' rows. `times`: where on one film to look. */
function answer(
  games: Film[],
  about: About,
  pair: (stat: Stat) => Shown[],
  times?: (stat: Stat) => [from: number, to: number][],
): FiguresAnswer {
  const rows = (list as StatList).stats.flatMap((stat): Shown[] => {
    // `scout.ts` alone reads those of the scouting report.
    if (
      stat.about === "scout" ||
      (stat.about === "team") !== (about === "team")
    )
      return [];
    if (stat.id === "third" && games.some((game) => game.practice)) return [];
    if (stat.about === "pair") return pair(stat);
    const some = Array.from({ length: several(stat) }, (_, i) =>
      figure(stat, i, games, about),
    );
    // Faceoffs stay one a dot; other numbers of one stat go as one.
    if (some.length > 1 && stat.kind !== "count") {
      const why = some.find((f) => f.why)?.why;
      const value = why
        ? null
        : stat.kind === "share"
          ? wholes(some)
          : some.map((f) => f.value as number);
      const { slow_ft_s, middle_ft_s, fast_ft_s } = stat.limits;
      return [
        {
          ...shown(stat, { value, low: null, high: null, why }),
          ...(stat.id === "pace" && {
            bounds: [slow_ft_s, middle_ft_s, fast_ft_s].map((v) =>
              mph(v as number),
            ),
          }),
        },
      ];
    }
    return some.map((one) => {
      const at = one.value !== null && told.has(stat.id) ? times?.(stat) : [];
      return { ...shown(stat, one), ...(at?.length && { moments: at }) };
    });
  });
  // Standing still is the first of the times at each speed: one page, one number.
  const pace = rows.find((row) => row.id === "pace")?.value;
  const still = rows.find((row) => row.id === "still");
  if (still && Array.isArray(pace))
    Object.assign(still, { value: pace[0], low: null, high: null });
  return {
    about: about === "team" ? "team" : "player",
    figures: rows.every((row) => row.why === "unseen") ? [] : rows,
  };
}

/**
 * One film's numbers for the replay page: the asked player's if the viewer may see them, else the team's,
 * which is then the very answer to asking for nobody. Nothing: the film is not theirs to see.
 * `who` is asked again once there is a place for the film. `make` is the reading of the page that asks.
 */
export async function filmFigures(
  sql: Sql,
  bucket: R2Bucket,
  places: Places,
  who: () => Viewer,
  id: string,
  sweater?: { number: number; color: number },
  make?: string | null,
): Promise<FiguresAnswer | undefined> {
  if (!granted(sql, who(), id)) return;
  return places.film(() => oneFilm(sql, bucket, who(), id, sweater, make));
}

async function oneFilm(
  sql: Sql,
  bucket: R2Bucket,
  viewer: Viewer,
  id: string,
  sweater?: { number: number; color: number },
  make?: string | null,
): Promise<FiguresAnswer | undefined> {
  const stands = () => {
    const now = granted(sql, viewer, id);
    if (now && !sameMaking(make, now.made)) throw new OtherMaking();
    return now;
  };
  stands();
  const read = await files(sql, bucket, viewer, id);
  const there = stands();
  const game = read && film(sql, viewer, read);
  // With no counts most tiles would only say that too little was seen.
  if (!game?.tally) return there && { about: "team", figures: [] };
  // Nobody is told of a sweater no member wears here.
  const worn = (number: number) =>
    game.worn(number, sweater?.color ?? 0).present.length > 0;
  const me = `${sweater?.number}/${sweater?.color}`;
  // A player is told of a sweater only where nobody else is noted for its number.
  const about: About =
    sweater &&
    worn(sweater.number) &&
    (viewer.staff ||
      game.worn(sweater.number, sweater.color).alone === viewer.personId) &&
    subject(game, { who: [me] })
      ? { who: [me] }
      : "team";
  const mates = () =>
    new Map(
      [...game.ours.keys()].flatMap((key) => {
        const [number, color] = key.split("/").map(Number) as [number, number];
        if (color !== sweater?.color || !worn(number)) return [];
        // Named only where the sweater is one person's.
        const person = game.worn(number, color).alone;
        return [[key, { number, person }] as const];
      }),
    );
  // Where the team plays itself no side is its team.
  if (about === "team" && !isGame(sql, id)) return { about, figures: [] };
  const his = game.mine.get(me);
  return answer(
    [game],
    about,
    (stat) => together(sql, [game], stat, me, mates()),
    (stat) => (about !== "team" && his ? moments(game, his, stat) : []),
  );
}

/** The season's games against another team that the viewer may open, newest first, each with its films, newest first. */
function seasonFilms(sql: Sql, viewer: Viewer, season: string) {
  const [clause, args] = seasonClause(season);
  const games = new Map<string, string[]>();
  for (const { id, game_id } of sql
    .exec<{ id: string; game_id: string }>(
      `SELECT j.id,j.game_id FROM hone_jobs j JOIN games g ON g.id=j.game_id
       WHERE j.team_id=?${clause} AND j.level='own' ORDER BY g.starts_at DESC,j.created DESC`,
      viewer.teamId,
      ...args,
    )
    .toArray()) {
    const film = `game-${id}`;
    if (!granted(sql, viewer, film) || !isGame(sql, film)) continue;
    const films = games.get(game_id) ?? [];
    games.set(game_id, films);
    films.push(film);
  }
  return [...games.values()];
}

/**
 * How many games are on film, for one person or the team, only for the place a page holds: the figures' own answer stays
 * the truth. A film's counts are in its files, so rows alone can tell one game too many.
 */
export function gamesOnFilm(
  sql: Sql,
  viewer: Viewer,
  season: string,
  person?: string,
) {
  const who = viewer.staff ? person : (viewer.personId ?? "");
  if (who !== undefined && !teamMemberIds(sql, viewer.teamId).includes(who))
    return 0;
  return seasonFilms(sql, viewer, season)
    .slice(0, maxGames)
    .filter((films) => {
      const newest = films.find((id) => onRows(sql, viewer, id));
      return (
        newest !== undefined &&
        (who === undefined || onRows(sql, viewer, newest, who))
      );
    }).length;
}

/** Our side of our newest games that have a counted record, newest first, one film each. */
export async function ownGames(
  sql: Sql,
  bucket: R2Bucket,
  viewer: Viewer,
  most: number,
): Promise<SideOf[]> {
  const out: SideOf[] = [];
  const season = currentSeason(sql, viewer.teamId);
  for (const films of seasonFilms(sql, viewer, season).slice(0, maxGames)) {
    for (const id of films) {
      const one = await files(sql, bucket, viewer, id);
      if (!one?.tally || !one.clock) continue;
      // Stored, our own side is shift 0 whichever it wore.
      const side = one.head.sides.a === one.own ? "a" : "b";
      out.push({ tally: one.tally, clock: one.clock, side, row: 0 });
      break;
    }
    if (out.length === most) break;
  }
  return out;
}

/** All that one film's sums stand on and that can change while the other films are read. */
function stood(sql: Sql, viewer: Viewer, id: string) {
  const grant = grantStands(sql, viewer, id);
  // Who was there and what the game sheet says decide whose a number is, and a Captain is told that.
  return grant && JSON.stringify([grant, noted(sql, id)]);
}

type Reduced = Film & { id: string; as: string; noted: number[] };

/** A film is large and a season has many: each becomes its sums by sweater, and the rest is let go. */
function reduce(
  sql: Sql,
  viewer: Viewer,
  one: NonNullable<Awaited<ReturnType<typeof files>>>,
  asked: string | undefined,
): Reduced | undefined {
  const early = film(sql, viewer, one);
  const as = stood(sql, viewer, one.id);
  if (!early?.tally || !as) return;
  const game = byPerson(early);
  const me = asked ? game.mine.get(asked) : undefined;
  const all = [...game.ours];
  const kept: Kept = new Map();
  for (const stat of (list as StatList).stats) {
    if (stat.about === "scout" || (stat.about === "team") !== !asked) continue;
    const whos = !asked
      ? [[theTeam]]
      : stat.about !== "pair"
        ? [...all.map(([, who]) => [who]), ...(me ? [[me]] : [])]
        : me
          ? all.filter(([key]) => key !== asked).map(([, who]) => [me, who])
          : [];
    for (let i = 0; i < several(stat); i++)
      for (const who of whos)
        kept.set(keptAs(stat, i, who), counted(game, who, stat, i));
  }
  return {
    ...game,
    ...{ shifts: new Map(), periods: undefined, tally: undefined },
    kept,
    id: one.id,
    as,
    noted: noted(sql, one.id).all.map((v) => printNumber(v.number)),
  };
}

async function season(
  sql: Sql,
  bucket: R2Bucket,
  places: Pick<Places, "film">,
  who: () => Viewer,
  { season, person }: { season?: string; person?: string },
): Promise<SeasonAnswer> {
  const viewer = who();
  const members = () => new Set(teamMemberIds(sql, viewer.teamId));
  // A player's own, whoever they ask for.
  const asked = !viewer.staff
    ? viewer.personId
    : person && members().has(person)
      ? person
      : undefined;
  const team = viewer.staff && !asked;
  const ids = seasonFilms(
    sql,
    viewer,
    season ?? currentSeason(sql, viewer.teamId),
  ).slice(0, maxGames);
  const read: (Reduced | undefined)[] = [];
  let next = 0;
  // Films are reduced one after another, each after a break of its own: breaks that end together are one break.
  let before: Promise<unknown> = Promise.resolve();
  // Four games at a time, each film in a place of its own, so whoever asks for one film gets in between.
  const lane = async () => {
    while (next < ids.length) {
      const at = next++;
      // The newest film of the game that has counts.
      for (const id of ids[at] as string[]) {
        read[at] = await places.film(async () => {
          const one = await files(sql, bucket, viewer, id);
          if (!one) return;
          // Other requests get a turn between two films.
          const mine = before
            .then(() => scheduler.wait(0))
            .then(() => reduce(sql, viewer, one, asked));
          before = mine.catch(() => {});
          return mine;
        });
        if (read[at]) break;
      }
    }
  };
  await Promise.all(
    Array.from({ length: 4 }, () =>
      lane().catch((error) => {
        next = ids.length;
        throw error;
      }),
    ),
  );
  const reduced = goodOf(read);
  // The reader and every film are asked once more: what changed in between is left out. Others get a turn between the
  // films, so it is all asked again if anything was written meanwhile: the answer is of one moment.
  const writes = () =>
    sql.exec<{ n: number }>("SELECT total_changes() n").one().n;
  let last: { present: Set<string>; still: Reduced[] } | undefined;
  // The last try lets nobody in, so that writing cannot put the answer off for ever.
  for (let tries = 2; !last; tries--) {
    const before = writes();
    const now = who();
    const present = members();
    const still: Reduced[] = [];
    for (const game of reduced) {
      if (tries) await scheduler.wait(0);
      if (stood(sql, now, game.id) === game.as) still.push(game);
    }
    if (writes() === before) last = { present, still };
  }
  const { present } = last;
  const gone = asked !== undefined && !present.has(asked);
  const games = gone ? [] : last.still;
  // Who has left counts no more, toward the five or toward what a number is pulled to. A number somebody wears
  // somewhere is no further person where nobody is noted for it.
  const noted = new Set(reduced.flatMap((game) => game.noted));
  for (const game of games)
    for (const key of game.ours.keys())
      if (
        key.startsWith("#")
          ? noted.has(Number(key.slice(1)))
          : !present.has(key)
      )
        game.ours.delete(key);
  const about: About = team ? "team" : { who: [asked ?? ""] };
  const count = team
    ? games.length
    : games.filter((game) => game.mine.has(asked ?? "")).length;
  // Newest first, so a teammate is shown under the number they wear now.
  const mates = () => {
    const all = new Map<string, { number: number; person: string }>();
    for (const game of games)
      for (const [key, { number }] of game.ours)
        if (present.has(key) && !all.has(key))
          all.set(key, { number: number as number, person: key });
    return all;
  };
  return {
    games: count,
    ...(count < 2
      ? { about: team ? "team" : "player", figures: [] }
      : answer(games, about, (stat) =>
          together(sql, games, stat, asked as string, mates()),
        )),
  };
}

/**
 * A season's figures, from two counted films on. A player is told their own, whoever they ask for; a Captain or
 * Alternate a present member's, else the team's. `who` is asked before the films are read and after. One season at a
 * time a server: each holds the sums of all its films.
 */
export function figures(
  sql: Sql,
  bucket: R2Bucket,
  places: Places,
  asker: string,
  who: () => Viewer,
  ask: { season?: string; person?: string } = {},
): Promise<SeasonAnswer> {
  return places.season(asker, (own) => season(sql, bucket, own, who, ask));
}
