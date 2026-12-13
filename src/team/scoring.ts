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
};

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
      return {
        period: /^[123]$/.test(goal.period) ? Number(goal.period) : null,
        ...(goal.period === "OT" && { overtime: true }),
        time: goal.clock.trim() || null,
        scorer: name(goal.scorer),
        ...(numeral && { numeral }),
        ...(viewer && viewer === scorer?.personId && { mine: true }),
        assists: goal.assists.map(name),
      };
    });
}
