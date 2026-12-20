import type { Position } from "../lineup";
import { isSkaterSlot, slotLine } from "../lineup-slots";
import {
  levelFor,
  type SmartInput,
  strengthOf,
  strengthTarget,
} from "./engine";
import type { DraftProjection } from "./projection";
import {
  compileSources,
  type Group,
  InvalidSource,
  membersFor,
  overlap,
  rotationScores,
  type SourceSpec,
  type UnitFacts,
  unitFacts,
} from "./sources";

export type Seat = {
  slot: string;
  position: Position | "X";
  personId: string | null;
  locked?: boolean;
};
type Occupied = Seat & { personId: string };
type Scores = ReturnType<ReturnType<typeof compileSources>>;
type Choice = Scores & {
  units: (UnitFacts & { group: Group; line: number })[];
  violations: number;
  imbalance: number;
};
export type Comparison = {
  from: string;
  to: string;
  before: Choice;
  after: Choice;
  gain: number;
  sensitive: boolean;
  pressureDependent?: true;
};
export type Ranking = {
  current: Choice[];
  alternative: Comparison | null;
  evaluated: number;
};
type Supported = (from: string, to: string) => boolean;
const EPS = 1e-9;
const MARGIN = 0.25;
const defaults = compileSources();

export function groupOf(seat: Seat): Group | null {
  switch (seat.position) {
    case "W":
    case "C":
      return "F";
    case "D":
      return "D";
    case "X":
      return "X";
    case "G":
      return null;
  }
}

/** Validate the resolved draft, never raw captain input. Suspended manual
 * locks can be absent from the automatic pool and must remain untouched. */
export function validShape(slots: Seat[], positional: boolean) {
  const names = new Set<string>();
  const people = new Set<string>();
  for (const { slot, personId, position } of slots) {
    if (
      names.has(slot) ||
      (personId !== null && (!personId || people.has(personId)))
    )
      return false;
    names.add(slot);
    if (personId !== null) people.add(personId);
    if (position === "G") {
      if (!/^G[1-4]$/.test(slot)) return false;
    } else if (!positional) {
      if (position !== "X" || !isSkaterSlot(slot) || !/^L[1-4]S/.test(slot))
        return false;
    } else if (
      !(position === "C" && /^L[1-4]C$/.test(slot)) &&
      !(position === "W" && /^L[1-4]W[12]$/.test(slot)) &&
      !(position === "D" && /^P[1-3][LR]$/.test(slot))
    )
      return false;
  }
  return true;
}

function safe(before: Choice, after: Choice, original: Choice, manual = false) {
  if (
    after.violations > before.violations ||
    after.imbalance > before.imbalance + EPS
  )
    return false;
  const low = (x: Choice, key: "coverage" | "video") =>
    Math.min(...x.units.map((u) => u[key]));
  const spread = (x: Choice) =>
    Math.max(...x.units.map((u) => u.production)) -
    Math.min(...x.units.map((u) => u.production));
  // A film example cannot buy a concession in production balance or
  // coverage, even when a source is missing from the weighted score.
  if (
    manual &&
    (spread(after) > spread(before) + EPS ||
      after.units.some((unit, i) => {
        const prior = before.units[i];
        return (
          !prior || unit.coverage < prior.coverage || unit.video < prior.video
        );
      }))
  )
    return false;
  if (
    (before.trace.production !== undefined &&
      spread(after) >
        Math.min(spread(original), spread(before)) + 0.05 + EPS) ||
    (before.trace.skillCover !== undefined &&
      low(after, "coverage") < low(before, "coverage")) ||
    (before.trace.video !== undefined &&
      low(after, "video") < low(before, "video"))
  )
    return false;
  const next = rotationScores(after.units);
  // Equal total shortages can still leave one line completely empty.
  if (
    rotationScores(before.units).some((v, i) => {
      const w = next[i];
      return (
        !w ||
        w.balance + EPS < v.balance ||
        w.minimum < v.minimum ||
        w.empty > v.empty
      );
    })
  )
    return false;
  return true;
}

function evaluateGroup(
  group: Group,
  seats: Occupied[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
  result: Ranking,
  score: typeof defaults,
  original?: Choice,
  supported?: Supported,
) {
  // A wholly open line does not participate in the comparison. Keep the
  // real line number with its facts, including when earlier lines are empty.
  const units = [...new Set(seats.map((s) => slotLine(s.slot)))].map(
    (line) => ({
      line,
      places: seats.filter((s) => slotLine(s.slot) === line),
    }),
  );
  const ids = seats.map((s) => s.personId);
  const members = membersFor(group, ids, projection);
  // Compare the same availability windows in every candidate. A half-hour
  // reply is open-ended, so never project a return at that boundary.
  const people = [...members.values()];
  const late = people.filter((m) => m.timing === "late");
  const arrivals = [
    ...new Set(
      late.flatMap((m) =>
        m.lateMinutes !== null && m.lateMinutes < 30 ? [m.lateMinutes] : [],
      ),
    ),
  ]
    .filter((t) =>
      late.some((m) => m.lateMinutes === null || m.lateMinutes > t),
    )
    .sort((a, b) => a - b);
  const levelsOf = new Map(ids.map((id) => [id, levelFor(levels, id, group)]));
  const bands = [...levelsOf.values()].map((l) => l.band).sort((a, b) => b - a);
  const targets = units.map(({ places }) =>
    group === "X" ? 0 : strengthTarget(group, places.length),
  );
  const count = targets.reduce((total, n) => total + n, 0);
  const upper = bands[count - 1] ?? 0;
  const cut = (upper + (bands[count] ?? upper)) / 2;
  const signals = projection.signals;
  const pressure =
    signals &&
    Number.isSafeInteger(signals.games) &&
    signals.games >= 3 &&
    Number.isSafeInteger(signals.attempts) &&
    signals.attempts >= 12 &&
    people.some(
      (a) =>
        a.retrieval &&
        people.some((b) => a !== b && b.support && overlap(a.timing, b.timing)),
    )
      ? signals.pressure
      : null;
  const evaluate = (): Choice => {
    let violations = 0,
      imbalance = 0;
    const facts = units.map(({ places, line }, i) => {
      const target = targets[i] ?? 0;
      let sum = 0,
        strong = 0,
        both = 0;
      const people = places.map(({ personId }) => {
        const level = levelsOf.get(personId);
        const member = members.get(personId);
        if (!level || !member) throw new InvalidSource("value");
        sum += level.band;
        const strength = strengthOf(level, cut);
        if (strength === 0) strong++;
        if (strength === 1) both++;
        return member;
      });
      if (target)
        violations +=
          Math.max(0, strong - target) + Math.max(0, target - strong - both);
      // The group mean is constant for every slot-preserving permutation.
      imbalance += (sum * sum) / places.length;
      return { group, line, ...unitFacts(group, people, pairs, arrivals) };
    });
    return {
      ...score(facts, pressure),
      units: facts,
      violations,
      imbalance,
    };
  };
  const before = evaluate();
  result.current.push(before);
  if (
    units.length < 2 ||
    (!supported &&
      !Object.keys(before.trace).length &&
      !Object.keys(pairs).length &&
      ![...members.values()].some((m) => m.together.size >= 2))
  )
    return;
  // Only a filled, unlocked place of the same kind can trade. All units are
  // evaluated on both sides. The other role group is unchanged, so cancels.
  // A manual reunion can keep every rotation count unchanged yet put
  // non-overlapping skaters together on the other side of the trade.
  const canJoin = (incoming: Occupied, outgoing: Occupied) => {
    const timing = members.get(incoming.personId)?.timing;
    return (
      timing &&
      seats.every(
        (other) =>
          other === outgoing ||
          slotLine(other.slot) !== slotLine(outgoing.slot) ||
          overlap(timing, members.get(other.personId)?.timing ?? "on_time"),
      )
    );
  };
  for (const [i, a] of seats.entries()) {
    if (a.locked) continue;
    for (const b of seats.slice(i + 1)) {
      if (
        b.locked ||
        a.position !== b.position ||
        slotLine(a.slot) === slotLine(b.slot) ||
        (supported &&
          (!supported(a.slot, b.slot) || !canJoin(a, b) || !canJoin(b, a)))
      )
        continue;
      [a.personId, b.personId] = [b.personId, a.personId];
      const after = evaluate();
      [a.personId, b.personId] = [b.personId, a.personId];
      result.evaluated++;
      if (!safe(before, after, original ?? before, !!supported)) continue;
      const gain = after.score - before.score;
      if (result.alternative && gain <= result.alternative.gain + EPS) continue;
      if (supported) {
        if (gain < 0 || losesUnderPressure(before, after, score, pressure, 0))
          continue;
      } else if (
        !Object.entries(after.trace).some(
          ([id, v]) =>
            v > (before.trace[id as keyof Scores["trace"]] ?? 0) + EPS,
        )
      )
        continue;
      result.alternative = {
        from: a.slot,
        to: b.slot,
        before,
        after,
        gain,
        sensitive: false,
      };
    }
  }
}

/** Search legal exchanges, with a stable slot order for equal gains. This is
 * bounded by 150 exchanges on the largest four-by-five skating roster. */
function search(
  slots: Seat[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
  score: typeof defaults,
  original?: readonly Choice[],
  supported?: Supported,
): Ranking {
  const result: Ranking = { current: [], alternative: null, evaluated: 0 };
  if (!validShape(slots, projection.positional)) return result;
  const occupied = slots
    .filter((s): s is Occupied => s.personId !== null && s.position !== "G")
    .map((s) => ({ ...s }))
    .sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  for (const group of ["F", "D", "X"] as const) {
    const seats = occupied.filter((s) => groupOf(s) === group);
    if (seats.length)
      evaluateGroup(
        group,
        seats,
        projection,
        levels,
        pairs,
        result,
        score,
        original?.[result.current.length],
        supported,
      );
  }
  return result;
}

function losesUnderPressure(
  before: Choice,
  after: Choice,
  score: typeof defaults,
  pressure: "one" | "two" | null | undefined,
  margin: number,
) {
  if (!pressure) return false;
  const opposite = pressure === "one" ? "two" : "one";
  for (const scenario of [null, opposite] as const)
    if (
      score(after.units, scenario).score - score(before.units, scenario).score <
      -margin - EPS
    )
      return true;
  return false;
}

/** Staff review alone may compare a tie. The predicate can only narrow
 * the legal exchanges. It supplies no points and never enters generation. */
export function compareSupported(
  slots: Seat[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
  supported: Supported,
): Comparison | null {
  const score = compileSources(undefined, projection.disabled);
  const compare = (p: DraftProjection, allow: Supported) =>
    search(slots, p, levels, pairs, score, undefined, allow).alternative;
  const swap = compare(projection, supported);
  if (!swap) return null;
  // Even a tie must stay safe with each official game left out. A gain
  // large enough for automatic selection must also keep its usual margin.
  for (const game of new Set(projection.production.map((r) => r.game))) {
    const next = compare(
      {
        ...projection,
        production: projection.production.filter((r) => r.game !== game),
      },
      (from, to) => from === swap.from && to === swap.to,
    );
    if (!next || (swap.gain > MARGIN + EPS && next.gain <= MARGIN + EPS))
      return null;
  }
  return swap;
}

/** The video gate tests each measured trend with one game removed. Check
 * the proposed trade as well, without the matchup or with the opposite
 * forecheck, then replay each official holdout. Fragile trades stay manual. */
export function compareDraft(
  slots: Seat[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
  sources?: readonly SourceSpec[],
  original?: readonly Choice[],
): Ranking {
  const score =
    sources || projection.disabled?.length
      ? compileSources(sources, projection.disabled)
      : defaults;
  const result = search(slots, projection, levels, pairs, score, original);
  const swap = result.alternative;
  if (!swap || swap.gain <= MARGIN + EPS) return result;
  const pressure = projection.signals?.pressure;
  if (
    swap.after.trace.matchup !== undefined &&
    losesUnderPressure(swap.before, swap.after, score, pressure, MARGIN)
  ) {
    swap.sensitive = true;
    swap.pressureDependent = true;
    return result;
  }
  if (!projection.production.length) return result;
  const fixed = slots.map((s) => ({
    ...s,
    locked: s.slot !== swap.from && s.slot !== swap.to,
  }));
  for (const game of new Set(projection.production.map((r) => r.game))) {
    const remaining = {
      ...projection,
      production: projection.production.filter((r) => r.game !== game),
    };
    // Both sides of a holdout use the same reference rates and spread.
    const next = search(fixed, remaining, levels, pairs, score).alternative;
    if (!next || next.gain <= MARGIN + EPS) {
      swap.sensitive = true;
      break;
    }
  }
  return result;
}

export function improveDraft(
  slots: Seat[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
) {
  // Preserve the starting production spread across the whole search. Small
  // concessions must never accumulate over several exchanges.
  let original: Choice[] | undefined;
  for (let pass = 0; pass < slots.length; pass++) {
    const { current, alternative } = compareDraft(
      slots,
      projection,
      levels,
      pairs,
      undefined,
      original,
    );
    original ??= current;
    if (
      !alternative ||
      alternative.sensitive ||
      alternative.gain <= MARGIN + EPS
    )
      break;
    const a = slots.find((s) => s.slot === alternative.from);
    const b = slots.find((s) => s.slot === alternative.to);
    if (!a || !b) break;
    [a.personId, b.personId] = [b.personId, a.personId];
  }
}
