// PROTOTYPE of P7b-2 (p7b-spec.md section 3): the forward or defence lean from a published stat line, and the
// placement swap. It lives in the simulation only; nothing in src/ imports it.

export type LeanParams = { hi: number; lo: number; shrink: number };
/** The spec's values: lean F at P(F) >= 0.8, lean D at <= 0.4, log-likelihood ratio shrunk by 0.7. */
export const SPEC_LEAN: LeanParams = { hi: 0.8, lo: 0.4, shrink: 0.7 };
/** Spec defaults, as multiples of the pool mean per skater-game (goals gbar, assists abar). */
export const RATE = { gF: 1.23, gD: 0.54, aF: 1.01, aD: 0.98 } as const;
const PRIOR_F = Math.log(2);

export type StatLine = { gp: number; goals: number; assists: number };
export type Pool = { gbar: number; abar: number };
/** Goal and assist rates per game of a forward (F) and a defenceman (D). */
export type Rates = { gF: number; gD: number; aF: number; aD: number };

/** The spec's defaults, from the pool means. */
export const defaultRates = (pool: Pool): Rates => ({
  gF: RATE.gF * pool.gbar,
  gD: RATE.gD * pool.gbar,
  aF: RATE.aF * pool.abar,
  aD: RATE.aD * pool.abar,
});

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** P(F) from goals and assists in gp games, Poisson likelihood ratio. */
export function probF(line: StatLine, rates: Rates, shrink: number): number {
  const { gp, goals, assists } = line;
  const { gF, gD, aF, aD } = rates;
  const logLR =
    goals * Math.log(gF / gD) -
    gp * (gF - gD) +
    assists * Math.log(aF / aD) -
    gp * (aF - aD);
  return sigmoid(PRIOR_F + shrink * logLR);
}

export type Lean = "F" | "D" | null;
export const leanOf = (p: number, params: LeanParams): Lean =>
  p >= params.hi ? "F" : p <= params.lo ? "D" : null;

export type Candidate = { id: string; seat: "F" | "D"; lean: Lean };

/**
 * Two skaters swap F and D seats only when that puts one on their lean and neither off. Candidates are taken in
 * personId order; each forward-seat candidate takes the first unused defence-seat candidate it can swap with.
 */
export function planSwaps(
  candidates: readonly Candidate[],
): [string, string][] {
  const byId = (a: Candidate, b: Candidate) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const fs = candidates.filter((c) => c.seat === "F").sort(byId);
  const ds = candidates.filter((c) => c.seat === "D").sort(byId);
  const used = new Set<string>();
  const out: [string, string][] = [];
  for (const f of fs) {
    // f moves to defence, d moves to forward.
    if (f.lean === "F") continue;
    for (const d of ds) {
      if (used.has(d.id) || d.lean === "D") continue;
      if (f.lean === "D" || d.lean === "F") {
        used.add(d.id);
        out.push([f.id, d.id]);
        break;
      }
    }
  }
  return out;
}
