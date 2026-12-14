export type Position = "C" | "W" | "D" | "G";
export type Rank = 1 | 2 | 3 | 4 | null;

export type LineupPlayer = {
  personId: string;
  ranks: Partial<Record<Position, Rank>>;
  answeredAt: number;
  debt: number;
  startedLastGame?: boolean;
  previous?: string;
};

export type Slot = {
  slot: string;
  position: Position;
  personId: string | null;
  locked: boolean;
};

export type LineupInput = {
  gameId: string;
  players: LineupPlayer[];
  template: { lines: 1 | 2 | 3 | 4; pairs: 2 | 3; goalies: number };
  locked: { slot: string; personId: string | null }[];
  /**
   * What `previous` counts. "slot" (default): moving to any other slot costs.
   * "position": only a change of position costs, the line-renumbering step is
   * skipped, and slot names never enter the assignment (columns are grouped by
   * position, and a lock on a slot the shape no longer has moves to the last
   * free slot of its position, or is released), so nothing that depends on
   * which line a person was on can decide who sits or where.
   */
  continuity?: "slot" | "position";
};

export type LineupResult = {
  slots: Slot[];
  spares: string[];
  short: Position[];
  issues: string[];
};

const RANK_COST: Record<number, number> = { 1: 0, 2: 10, 3: 30, 4: 60 };
const UNRANKED_COST = 45;
const NO_COST = 1000;
const MOVE_COST = 3;
const COST_SCALE = 1000;
const FAIRNESS_CAP = 5;
const FAIRNESS_STEP = 2;
const POSITIONS: Position[] = ["C", "W", "D", "G"];

const encoder = new TextEncoder();

export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of encoder.encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function slotPosition(slot: string): Position | null {
  if (/^L\d+C$/.test(slot)) return "C";
  if (/^L\d+W\d+$/.test(slot)) return "W";
  if (/^P\d+[LR]$/.test(slot)) return "D";
  if (/^G\d+$/.test(slot)) return "G";
  return null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A debt that is not a finite number is no debt: it never reaches a cost, where it would stall the assignment. */
const debtOf = (player: LineupPlayer): number =>
  Number.isFinite(player.debt) ? player.debt : 0;

/** A number that is not finite sorts as the lowest, so no comparison sees NaN and breaks the order. */
const lowestIfNotFinite = (value: number): number =>
  Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
const compareNumbers = (a: number, b: number): number => {
  const [x, y] = [lowestIfNotFinite(a), lowestIfNotFinite(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

function positionCost(player: LineupPlayer, position: Position): number {
  const rank = player.ranks[position];
  if (rank === undefined) return UNRANKED_COST;
  if (rank === null) return NO_COST;
  const base = RANK_COST[rank] ?? UNRANKED_COST;
  return rank <= 2
    ? base - FAIRNESS_STEP * Math.min(debtOf(player), FAIRNESS_CAP)
    : base;
}

/** Minimum-cost assignment of n rows to n columns (Hungarian, integer costs): the column of each row, and whether an edge lies on some optimal assignment. */
function hungarian(cost: number[][]) {
  const n = cost.length;
  const g = (list: number[], index: number): number => list[index] ?? 0;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0);
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = g(p, j0);
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = g(cost[i0 - 1] ?? [], j - 1) - g(u, i0) - g(v, j);
        if (cur < g(minv, j)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (g(minv, j) < delta) {
          delta = g(minv, j);
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[g(p, j)] = g(u, g(p, j)) + delta;
          v[j] = g(v, j) - delta;
        } else {
          minv[j] = g(minv, j) - delta;
        }
      }
      j0 = j1;
    } while (g(p, j0) !== 0);
    do {
      const j1 = g(way, j0);
      p[j0] = g(p, j1);
      j0 = j1;
    } while (j0 !== 0);
  }
  const result = new Array<number>(n).fill(0);
  for (let j = 1; j <= n; j++) result[g(p, j) - 1] = j - 1;
  // With integer costs the duals are integers, so an edge is on an optimal
  // assignment exactly when its reduced cost is 0.
  return {
    result,
    tight: (i: number, j: number) =>
      g(cost[i] ?? [], j) === g(u, i + 1) + g(v, j + 1),
  };
}

/** Both lineup formats use the same unique players, goalie rotation and first-reply tie break. */
export function lineupPool(input: LineupInput) {
  const { gameId } = input;
  const issues: string[] = [];
  // One lock per person: the first entry keeps them, a later one would dress them twice, so it is refused and its slot left open.
  const lockedIds = new Set<string>();
  const locks: LineupInput["locked"] = [];
  for (const entry of input.locked) {
    if (entry.personId && lockedIds.has(entry.personId)) {
      issues.push(
        `${entry.personId} locked twice, kept at ${locks.find((kept) => kept.personId === entry.personId)?.slot}`,
      );
      continue;
    }
    if (entry.personId) lockedIds.add(entry.personId);
    locks.push(entry);
  }

  const order = (a: LineupPlayer, b: LineupPlayer): number =>
    compareNumbers(a.answeredAt, b.answeredAt) ||
    fnv1a(`${gameId}:${a.personId}`) - fnv1a(`${gameId}:${b.personId}`) ||
    (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0);

  const seen = new Set<string>();
  const pool = input.players
    .filter((player) => {
      if (lockedIds.has(player.personId) || seen.has(player.personId))
        return false;
      seen.add(player.personId);
      return true;
    })
    .sort(order);

  const goalRank = (player: LineupPlayer): number | null =>
    player.ranks.G ?? null;
  const goalies = pool
    .filter((player) => (goalRank(player) ?? 9) <= 2)
    .sort(
      (a, b) =>
        Number(a.startedLastGame === true) -
          Number(b.startedLastGame === true) ||
        (goalRank(a) as number) - (goalRank(b) as number) ||
        compareNumbers(debtOf(a), debtOf(b)) ||
        order(a, b),
    );
  const goalieIds = new Set(goalies.map((player) => player.personId));
  const skaters = pool.filter((player) => !goalieIds.has(player.personId));

  return { locks, pool, goalies, skaters, order, issues };
}

export function buildLineup(input: LineupInput): LineupResult {
  const { gameId, template } = input;
  const positionOnly = input.continuity === "position";
  const { locks, pool, goalies, skaters, order, issues } = lineupPool(input);
  // Locked slots, in input order, keep their person (or stay open).
  const lockedBySlot = new Map<string, string | null>();
  for (const entry of locks) {
    if (slotPosition(entry.slot) === null) {
      issues.push(`Unknown slot ${entry.slot}`);
      continue;
    }
    lockedBySlot.set(entry.slot, entry.personId);
  }
  const lockedSkaters = [...lockedBySlot].filter(
    ([slot, personId]) => personId !== null && slotPosition(slot) !== "G",
  ).length;
  // A locked slot left open (its player went Out) still counts toward the shape, so the spares fill its line.
  const lockedOpen = [...lockedBySlot].filter(
    ([slot, personId]) => personId === null && slotPosition(slot) !== "G",
  ).length;

  // Shape.
  const total = skaters.length + lockedSkaters + lockedOpen;
  const pairs = clamp(Math.round(total / 5), 1, template.pairs);
  const forwards = total - 2 * pairs;
  const lines = clamp(Math.floor(forwards / 3), 1, template.lines);

  const slots: Slot[] = [];
  for (let line = 1; line <= lines; line++) {
    slots.push({
      slot: `L${line}C`,
      position: "C",
      personId: null,
      locked: false,
    });
    slots.push({
      slot: `L${line}W1`,
      position: "W",
      personId: null,
      locked: false,
    });
    slots.push({
      slot: `L${line}W2`,
      position: "W",
      personId: null,
      locked: false,
    });
  }
  for (let pair = 1; pair <= pairs; pair++) {
    slots.push({
      slot: `P${pair}L`,
      position: "D",
      personId: null,
      locked: false,
    });
    slots.push({
      slot: `P${pair}R`,
      position: "D",
      personId: null,
      locked: false,
    });
  }
  for (let g = 1; g <= Math.max(template.goalies, 1); g++) {
    slots.push({ slot: `G${g}`, position: "G", personId: null, locked: false });
  }
  // Position mode: nothing that depends on a slot name may decide who sits. A
  // position keeps as many locks as the shape has slots for it, chosen by a
  // per-game hash of the person (open ones last); the others are released (the
  // person is placed like anyone else) or dropped. A kept lock on a slot the
  // shape does not have is carried to the last free slot of its position, so
  // it never adds a dressed spot.
  const compare = <T extends string | number>(a: T, b: T): number =>
    a < b ? -1 : a > b ? 1 : 0;
  const released: LineupPlayer[] = [];
  const carried: [string | null, Position][] = [];
  const dropped = new Set<string>();
  if (positionOnly) {
    for (const position of ["C", "W", "D"] as Position[]) {
      const capacity = slots.filter((entry) => entry.position === position);
      const entries = [...lockedBySlot].filter(
        ([slot]) => slotPosition(slot) === position,
      );
      // A total order: a held person before an open slot, then the game's hash, the id, the slot.
      entries.sort(([slotA, a], [slotB, b]) => {
        if (a === null || b === null) {
          if (a !== b) return a === null ? 1 : -1;
          return compare(slotA, slotB);
        }
        return (
          compare(fnv1a(`${gameId}:${a}`), fnv1a(`${gameId}:${b}`)) ||
          compare(a, b) ||
          compare(slotA, slotB)
        );
      });
      for (const [slot, personId] of entries.slice(capacity.length)) {
        dropped.add(slot);
        const player = input.players.find(
          (entry) => entry.personId === personId,
        );
        if (player) released.push(player);
      }
    }
  }
  for (const [slot, personId] of lockedBySlot) {
    if (dropped.has(slot)) continue;
    const position = slotPosition(slot) as Position;
    const existing = slots.find((entry) => entry.slot === slot);
    if (existing) {
      existing.personId = personId;
      existing.locked = true;
    } else if (positionOnly && position !== "G") {
      carried.push([personId, position]);
    } else {
      slots.push({ slot, position, personId, locked: true });
    }
  }
  carried.sort(
    ([a], [b]) =>
      Number(a === null) - Number(b === null) ||
      fnv1a(`${gameId}:${a}`) - fnv1a(`${gameId}:${b}`) ||
      compare(a ?? "", b ?? ""),
  );
  for (const [personId, position] of carried) {
    const target = slots.findLast(
      (entry) => entry.position === position && !entry.locked,
    );
    if (target) {
      target.personId = personId;
      target.locked = true;
    }
  }

  // Goalies.
  const goalSlots = slots.filter(
    (entry) => entry.position === "G" && !entry.locked,
  );
  const spares: LineupPlayer[] = [];
  if (
    goalies.length === 0 &&
    !slots.some((entry) => entry.position === "G" && entry.personId)
  ) {
    issues.push("No goalie");
  }
  goalies.forEach((player, index) => {
    const target = goalSlots[index];
    if (target) target.personId = player.personId;
    else spares.push(player);
  });

  // Assignment of skaters to the free skater slots.
  const free = slots.filter((entry) => entry.position !== "G" && !entry.locked);
  if (positionOnly) {
    // Columns grouped by position, in slot order inside each: which named slot
    // is locked never moves a column index.
    const rank = (entry: Slot): number => POSITIONS.indexOf(entry.position);
    free.sort((a, b) => rank(a) - rank(b));
    skaters.push(...released);
    skaters.sort(order);
  }
  const rows = skaters.length;
  const cols = free.length;
  const n = Math.max(rows, cols);
  // Costs are scaled to integers here, so the comparison below is exact even
  // when `debt` is fractional.
  const matrix: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    for (let j = 0; j < n; j++) {
      let value = 0;
      const player = skaters[i];
      const target = free[j];
      if (player && target) {
        value = positionCost(player, target.position);
        if (player.previous !== undefined) {
          const moved = positionOnly
            ? slotPosition(player.previous) !== target.position
            : player.previous !== target.slot;
          if (moved) value += MOVE_COST;
        }
      }
      row.push(Math.round(value * COST_SCALE));
    }
    matrix.push(row);
  }
  // Two keys, compared in order: total cost first, then the tie-break. The
  // second pass only uses edges that lie on a minimum-cost assignment; the
  // others cost more than any sum of tie-break values, so no real cost
  // difference, however small, can be overridden at any size.
  let chosen: number[] = [];
  if (n > 0) {
    const optimal = hungarian(matrix);
    const forbidden = n * n * n;
    const tieBreak = matrix.map((row, i) =>
      row.map((_, j) =>
        optimal.tight(i, j)
          ? // Earlier players get the earlier slots on equal cost.
            (n - 1 - i) * j
          : forbidden,
      ),
    );
    chosen = hungarian(tieBreak).result;
  }
  skaters.forEach((player, i) => {
    const column = chosen[i] ?? -1;
    const target = free[column];
    if (target) {
      target.personId = player.personId;
    } else {
      spares.push(player);
    }
  });

  // Lines: within a position, lower cost fills the earlier line; players keeping their previous slot stay.
  const byId = new Map(pool.map((player) => [player.personId, player]));
  for (const position of positionOnly ? [] : (["C", "W", "D"] as Position[])) {
    const group = free.filter(
      (entry) => entry.position === position && entry.personId,
    );
    const kept = new Set<string>();
    const movers: LineupPlayer[] = [];
    for (const entry of group) {
      const player = byId.get(entry.personId as string) as LineupPlayer;
      if (player.previous === entry.slot) kept.add(entry.slot);
      else movers.push(player);
    }
    movers.sort(
      (a, b) =>
        compareNumbers(positionCost(a, position), positionCost(b, position)) ||
        order(a, b),
    );
    const open = group.filter((entry) => !kept.has(entry.slot));
    open.forEach((entry, index) => {
      entry.personId = movers[index]?.personId ?? null;
    });
  }

  // Short and issues.
  const short = new Set<Position>();
  for (const entry of slots) {
    if (!entry.personId) {
      short.add(entry.position);
      continue;
    }
    const player =
      byId.get(entry.personId) ??
      input.players.find((p) => p.personId === entry.personId);
    if (!player) continue;
    const rank = player.ranks[entry.position];
    if (rank === null) {
      short.add(entry.position);
      if (!entry.locked)
        issues.push(`${entry.personId} placed at ${entry.position} marked No`);
    } else if (rank === undefined || rank >= 3) {
      short.add(entry.position);
    }
  }

  const sortedSpares = [...spares].sort(order).map((player) => player.personId);
  return {
    slots,
    spares: sortedSpares,
    short: POSITIONS.filter((position) => short.has(position)),
    issues,
  };
}
