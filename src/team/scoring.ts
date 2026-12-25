import type { Sheet } from "./result";

/** A row on the team's side of the sheet. Older clients treat OT and
 * unrecorded periods alike, so keep the additional evidence separate. */
export type GoalRow = {
  period: number | null;
  overtime?: true;
  time: string | null;
  scorer: string;
  numeral?: string;
  mine?: true;
  assists: string[];
  /** The assists' numbers in the same order, empty where the sheet has none. */
  assistNumerals?: string[];
  /** Who they are, where the sheet's player is linked to a person. */
  scorerId?: string;
  assistIds?: (string | null)[];
};

/** A goal against us: when it fell, and how many of ours stood before it. */
export type GoalAgainst = Pick<GoalRow, "period" | "overtime" | "time"> & {
  after: number;
};

const when = (goal: Sheet["goals"][number]) => ({
  period: /^[123]$/.test(goal.period) ? Number(goal.period) : null,
  ...(goal.period === "OT" && { overtime: true as const }),
  time: goal.clock.trim() || null,
});

/** Nobody of the other team is named. */
export function goalsAgainst(sheet: Sheet | null): GoalAgainst[] {
  let after = 0;
  return (sheet?.goals ?? []).flatMap((goal) => {
    if (!goal.ours) return [{ ...when(goal), after }];
    after++;
    return [];
  });
}

/** Preserve the sheet's sequence. A player's name, jersey and identity
 * all come from the same reference, never a lookup by display name. */
export function teamGoals(sheet: Sheet | null, viewer?: string): GoalRow[] {
  if (!sheet) return [];
  const player = (ref: string | null) => {
    const found = ref ? sheet.players.get(ref) : undefined;
    return found?.ours ? found : undefined;
  };
  const name = (ref: string | null) => player(ref)?.name.trim() || "Unknown";
  return sheet.goals
    .filter((goal) => goal.ours)
    .map((goal) => {
      const scorer = player(goal.scorer);
      const numeral = scorer?.number.trim();
      const numerals = goal.assists.map(
        (ref) => player(ref)?.number.trim() ?? "",
      );
      const assistIds = goal.assists.map(
        (ref) => player(ref)?.personId ?? null,
      );
      return {
        ...when(goal),
        scorer: goal.nobody ?? name(goal.scorer),
        ...(scorer?.personId && { scorerId: scorer.personId }),
        ...(assistIds.some(Boolean) && { assistIds }),
        ...(numeral && { numeral }),
        ...(viewer && viewer === scorer?.personId && { mine: true }),
        assists: goal.assists.map(name),
        ...(numerals.some(Boolean) && { assistNumerals: numerals }),
      };
    });
}
