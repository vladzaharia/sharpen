// From stored sums to a number with its range, for one game or many. grant.ts says who may see it.
import { recordHead, recordPart } from "./feet";
import {
  type Head,
  type PathRow,
  RATE,
  type Shift,
  type Stat,
  type StatList,
  type Tally,
} from "./form";
import {
  figuresOf,
  ownColor,
  type RecordGrant,
  recordGrant,
  sidedRows,
} from "./grant";
import { openRecord } from "./judge";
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
export type Ask = {
  games: string[];
  about:
    | { player: number; color: number }
    | { pair: [number, number]; color: number }
    | "team";
  /** A stat with several sums answers once for each, in the order of stats.json. */
  ids: string[];
};

const maxGames = 60;
/** Fewer of ours than this and there is no usual: it would tell of the others. */
const fewest = 5;

type Sweater = { ids: number[]; sure: number };
/** One game as it is read now: everybody of ours in it, and of them those the viewer may see. */
type Film = {
  parts: Head["parts"];
  shifts: Map<number, Shift>;
  ours: Map<string, Sweater>;
  mine: Set<string>;
  tally: Tally | undefined;
};
/** What one game gives for one number. `under`: the second sum of a ratio. */
type Counted = {
  top: number;
  bottom: number;
  under?: [top: number, bottom: number];
  counts?: number[];
  x?: number;
};
type One = Counted & { sure: number };

type Sql = Parameters<typeof recordGrant>[0];
type Viewer = Parameters<typeof recordGrant>[1];

const add = (all: number[]) => all.reduce((a, x) => a + x, 0);
const goodOf = <T>(all: (T | undefined)[]) =>
  all.filter((x): x is T => x !== undefined);

async function files(sql: Sql, bucket: R2Bucket, viewer: Viewer, id: string) {
  const prefix = recordGrant(sql, viewer, id)?.prefix;
  if (!prefix) return;
  const head = await recordHead(bucket, prefix);
  if (!head) return;
  const [shifts, paths, tally] = await Promise.all([
    recordPart(bucket, prefix, head, "shifts"),
    recordPart(bucket, prefix, head, "paths"),
    storedTally(bucket, prefix, head, ownColor(sql, id.slice(5))),
  ]);
  if (!shifts || !paths) return;
  return {
    id,
    prefix,
    head,
    shifts: shifts as Shift[],
    paths: paths as PathRow[],
    tally,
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
    shifts,
    paths,
    tally,
  }: NonNullable<Awaited<ReturnType<typeof files>>>,
): Film | undefined {
  const grant = recordGrant(sql, viewer, id);
  if (grant?.prefix !== prefix) return;
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const rows = sidedRows(grant, head.sides, paths);
  const read = (some: RecordGrant["figures"]) => {
    const { players } = figuresOf(
      { ...grant, figures: some },
      openRecord(head, {}),
      shifts,
      head.sides,
      paths,
    );
    const all = new Map<string, Sweater>();
    for (const ids of players) {
      const met = ids.flatMap((shift) =>
        (byId.get(shift)?.parts ?? []).flatMap(([path, a, b]) =>
          rows.filter((r) => r[0] === path && a <= r[6] && r[5] <= b),
        ),
      );
      const [, number, color] = met[0] ?? [];
      if (number != null)
        all.set(`${number}/${color}`, {
          ids,
          sure: add(met.map((r) => r[4])) / met.length,
        });
    }
    return all;
  };
  try {
    return {
      parts: head.parts,
      shifts: byId,
      ours: read(grant.ours),
      mine: new Set(read(grant.figures).keys()),
      tally: tally?.list === list.version ? tally : undefined,
    };
  } catch {
    return;
  }
}

/** Whose shifts are asked about in one game. Nothing: not there, or not the viewer's to see. */
function subject(game: Film, about: Ask["about"]): Sweater[] | undefined {
  if (about === "team") return [{ ids: [0], sure: 100 }];
  const keys =
    "player" in about
      ? [`${about.player}/${about.color}`]
      : about.pair.map((n) => `${n}/${about.color}`);
  // Two are open to those two, and to who sees all of ours.
  if (!keys.some((k) => game.mine.has(k)) || new Set(keys).size < keys.length)
    return;
  const found = goodOf(keys.map((k) => game.ours.get(k)));
  return found.length === keys.length ? found : undefined;
}

/** The middle of what lies in 16 steps. */
function middle(counts: number[], steps: number[]) {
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

const shiftsOf = (game: Film, { ids }: Sweater) =>
  goodOf(ids.map((id) => game.shifts.get(id))).sort((a, b) => a.on - b.on);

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
  return { top: rests.length, bottom: rests.length, counts };
}

/** What one game gives the `i`th number of a stat. Nothing: no chance to tell it. */
function counted(
  game: Film,
  who: Sweater[],
  stat: Stat,
  i: number,
): Counted | undefined {
  if (!stat.needs.every((name) => game.parts[name])) return;
  let out: Counted | undefined;
  if (!stat.sums.length) out = fromShifts(game, who, stat);
  else {
    const { tally } = game;
    if (!tally) return;
    const ids = new Set(who[0]?.ids);
    const of = <R extends [number, number, number, ...unknown[]]>(
      rows: R[],
      sum: string | undefined,
      period?: number,
    ) => {
      const key = tally.keys.indexOf(sum ?? "");
      return rows.filter(
        (r) =>
          r[2] === key &&
          ids.has(r[0]) &&
          (period === undefined || r[1] === period),
      );
    };
    const total = (rows: Tally["rows"]): [number, number] => [
      add(rows.map((r) => r[3])),
      add(rows.map((r) => r[4])),
    ];
    if (stat.kind === "ratio") {
      // One sum against another, or one sum in two periods.
      const { period, against } = stat.limits;
      const over = of(tally.rows, stat.sums[0], period);
      const under = total(of(tally.rows, stat.sums[1], against));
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
    case "middle":
      return middle(
        Array.from({ length: 16 }, (_, i) =>
          add(games.map((g) => g.counts?.[i] ?? 0)),
        ),
        stat.steps as number[],
      );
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

function figure(
  stat: Stat,
  i: number,
  games: Film[],
  about: Ask["about"],
): Figure {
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

/** The asked numbers of the games the viewer may see. What is not there and what is not theirs look alike. */
export async function figures(
  sql: Sql,
  bucket: R2Bucket,
  viewer: Viewer,
  ask: Ask,
): Promise<Figure[]> {
  const ids = [...new Set(ask.games)].slice(0, maxGames);
  const read: Awaited<ReturnType<typeof files>>[] = [];
  // A few at a time: one game's files can be megabytes.
  for (let at = 0; at < ids.length; at += 4)
    read.push(
      ...(await Promise.all(
        ids.slice(at, at + 4).map((id) => files(sql, bucket, viewer, id)),
      )),
    );
  const games = goodOf(goodOf(read).map((one) => film(sql, viewer, one)));
  const { about } = ask;
  const fits = (stat: Stat) =>
    about === "team"
      ? stat.about === "team"
      : "pair" in about
        ? stat.about === "pair"
        : stat.about === "player" || stat.about === "goalie";
  return (list as StatList).stats
    .filter((stat) => ask.ids.includes(stat.id) && fits(stat))
    .flatMap((stat) =>
      Array.from(
        { length: stat.kind === "ratio" ? 1 : stat.sums.length || 1 },
        (_, i) => figure(stat, i, games, about),
      ),
    );
}
