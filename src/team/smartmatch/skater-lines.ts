import { fnv1a, lineupPool } from "../lineup";
import { isSkaterSlot, slotLine } from "../lineup-slots";
import { type DraftInput, draftHistory } from "./build";
import { levelFor } from "./engine";
import { improveDraft } from "./ranking";
import { pairKey } from "./rating";

type Slot = { slot: string; position: "G" | "X"; personId: string | null };
type Line = { number: number; fixed: string[]; free: string[]; size: number };

/**
 * No skating positions. Pick the dressed players before looking at team history.
 * Each line has up to five interchangeable places. Spread a short bench evenly,
 * keeping the captain's locks and leaving a vacated lock open.
 */
export function buildSkaterLines(input: DraftInput) {
  const { template, levels } = input;
  const { locks: held, pool, goalies, skaters } = lineupPool(input);
  const locks = new Map(held.map(({ slot, personId }) => [slot, personId]));
  const locked = [...locks.keys()].filter(isSkaterSlot);
  const total = skaters.length + locked.length;
  const count = Math.max(
    1,
    ...locked.map(slotLine),
    Math.min(template.lines, Math.ceil(total / 5)),
  );
  const lines: Line[] = Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const names = locked.filter((s) => slotLine(s) === number);
    return {
      number,
      fixed: names.flatMap((s) => locks.get(s) ?? []),
      free: [],
      size: names.length,
    };
  });
  const dressed = skaters
    .slice(0, count * 5 - locked.length)
    .map((player) => player.personId);
  for (let i = 0; i < dressed.length; i++) {
    const next = lines.reduce((a, b) => (a.size <= b.size ? a : b));
    next.size++;
  }

  // Use both sets of evidence without looking at anyone's ranked preferences.
  // Prefer the better-supported band when a skater has played in both roles.
  const band = (id: string) => levelFor(levels, id, "X").band;
  const previous = new Map(input.players.map((p) => [p.personId, p.previous]));
  const lastLine = (id: string) => slotLine(previous.get(id) ?? "");
  // Under Hone the first group in the search has no fixed line number.
  // Derive a stable permutation from the game, respecting the size and locks of each line.
  const order = [...lines];
  if (input.method === "smartmatch") {
    for (let i = count - 1; i > 0; i--) {
      const j = fnv1a(`line:${i}:${input.gameId}`) % (i + 1);
      [order[i], order[j]] = [order[j] as Line, order[i] as Line];
    }
  }
  const priority = new Map(order.map((line, i) => [line.number, i]));
  const previousOrder = (id: string) => priority.get(lastLine(id)) ?? count;
  dressed.sort(
    (a, b) => band(b) - band(a) || previousOrder(a) - previousOrder(b),
  );
  // Traditional stacks the strongest line first. Hone starts with the same
  // deterministic assignment, then trades skaters to even out line strength.
  let at = 0;
  for (const line of order) {
    const places =
      line.size - locked.filter((s) => slotLine(s) === line.number).length;
    line.free = dressed.slice(at, at + places);
    at += places;
  }
  const history =
    input.method === "smartmatch" && count > 1
      ? draftHistory(input, false)
      : null;
  if (history) {
    const pairs = history.pairs ?? {};
    const score = (line: Line) => {
      const ids = [...line.fixed, ...line.free];
      const sum = ids.reduce((n, id) => n + band(id), 0);
      let value = (sum * sum) / Math.max(1, ids.length);
      for (const [i, a] of ids.entries()) {
        if (lastLine(a) !== line.number) value += 0.01;
        for (const b of ids.slice(i + 1))
          value -=
            0.1 *
            ((pairs[pairKey("F", a, b)] ?? 0) +
              (pairs[pairKey("D", a, b)] ?? 0));
      }
      return value;
    };
    // Four unrestricted groups of five would exceed the positional engine's
    // search limit. Bounded pairwise improvements keep even a full bench small.
    for (let pass = 0; pass < dressed.length; pass++) {
      let improved = false;
      for (const [i, left] of order.entries()) {
        for (const right of order.slice(i + 1)) {
          let best = score(left) + score(right);
          for (const j of left.free.keys()) {
            for (const k of right.free.keys()) {
              const swap = () => {
                const a = left.free[j] as string;
                left.free[j] = right.free[k] as string;
                right.free[k] = a;
              };
              swap();
              const next = score(left) + score(right);
              if (next < best - 1e-9) {
                best = next;
                improved = true;
              } else swap();
            }
          }
        }
      }
      if (!improved) break;
    }
  }

  const slots: Slot[] = [];
  for (const line of lines) {
    // Keep the same internal place for a returning linemate. Its number is
    // never a position or a rank. A short first unit still has five places.
    const names = Array.from(
      { length: 5 },
      (_, index) => `L${line.number}S${index + 1}`,
    );
    const open = new Set(names.filter((s) => !locks.has(s)));
    const filled = new Map(locks);
    const rest: string[] = [];
    for (const id of line.free) {
      const was = previous.get(id);
      if (was && open.delete(was)) filled.set(was, id);
      else rest.push(id);
    }
    // Neither method exposes the strength order used to form the groups.
    const key = (id: string) => fnv1a(`${id}:${input.gameId}`);
    rest.sort((a, b) => key(a) - key(b) || a.localeCompare(b));
    for (const slot of open) {
      const id = rest.shift();
      if (id || total < 5) filled.set(slot, id ?? null);
    }
    for (const slot of names)
      if (filled.has(slot))
        slots.push({ slot, position: "X", personId: filled.get(slot) ?? null });
  }
  const goals = Math.max(
    1,
    template.goalies,
    ...[...locks.keys()].filter((s) => s.startsWith("G")).map(slotLine),
  );
  for (let i = 1; i <= goals; i++) {
    const slot = `G${i}`;
    slots.push({
      slot,
      position: "G",
      personId:
        (locks.has(slot) ? locks.get(slot) : goalies.shift()?.personId) ?? null,
    });
  }
  if (history?.projection) {
    const ranked = slots.map((s) => ({ ...s, locked: locks.has(s.slot) }));
    improveDraft(
      ranked,
      history.projection,
      levels,
      history.historicalPairs ?? {},
    );
    for (const [i, s] of slots.entries())
      s.personId = ranked[i]?.personId ?? null;
  }
  const seated = new Set(slots.map((s) => s.personId));
  return {
    slots,
    spares: pool.flatMap((p) => (seated.has(p.personId) ? [] : [p.personId])),
  };
}
