import { type GoalStep, isTimed, periodWords, spread } from "./goals";

/** The horn, in percent of the sheet. What comes after it is the rest of the night. */
const HORN = 88;
const PERIODS = ["1st", "2nd", "3rd"];

type Final = { home: number; away: number };

/** Whether the goals add up to the final. A shootout is won without one. */
export function isWhole(steps: GoalStep[], final: Final, decided = false) {
  const [us, them] = steps.at(-1)?.score ?? [0, 0];
  const missing = [final.home - us, final.away - them];
  return (
    steps.length > 0 &&
    missing.every((goals) => goals >= 0) &&
    missing.reduce((sum, goals) => sum + goals, 0) <= (decided ? 1 : 0)
  );
}

/** The lead as steps over the three periods, drawn in a box of 100 by 100. While goals are
 * missing nobody knows the lead: every scorer stands on the red line. */
export function leadOf(steps: GoalStep[], whole = true) {
  const lead = steps.map(({ score: [us, them] }) => (whole ? us - them : 0));
  const high = Math.max(1, ...lead);
  const low = Math.min(0, ...lead);
  const at = spread(steps);
  const y = (goals: number) =>
    Number((((high - goals) / (high - low)) * 100).toFixed(2));
  const edge = `M0 ${y(0)}${lead
    .map((goals, i) => `H${(at[i] ?? 0).toFixed(2)}V${y(goals)}`)
    .join("")}H100`;
  return {
    at,
    /** Steps from the lowest to the highest. */
    height: high - low,
    /** Steps under a tied score. */
    under: 0 - low,
    /** Of each goal, from the lowest step up. */
    level: lead.map((goals) => goals - low),
    edge,
    area: `${edge}V${y(0)}H0Z`,
    /** Many goals stand closer together, so each is smaller. */
    fit: Math.min(1, 86 / Math.max(1, steps.length) / 13.6),
  };
}

const seconds = (time: string | null) => {
  const [, minutes, rest] = /^(\d{1,2}):(\d{2})$/.exec(time ?? "") ?? [];
  return rest ? Number(minutes) * 60 + Number(rest) : null;
};

/** What the clock shows when the replay stands at `x` percent. It runs from one goal of a
 * period to the next, and shows no time that no goal gives: without any, the clock stays dark. */
export function clockAt(steps: GoalStep[], at: number[], x: number) {
  if (!isTimed(steps)) return "";
  const coming = at.findIndex((place) => place > x);
  const index = (coming < 0 ? steps.length : coming) - 1;
  const last = steps[index];
  const next = steps[index + 1];
  const period = last?.overtime
    ? "OT"
    : (PERIODS[Math.floor(x / (HORN / 3))] ?? "3rd");
  if (!last?.time || periodWords(last) !== period) return period;
  const from = seconds(last.time);
  const to = next && periodWords(next) === period ? seconds(next.time) : null;
  if (from === null || to === null) return `${period} ${last.time}`;
  const start = at[index] ?? 0;
  const way = (x - start) / ((at[index + 1] ?? 100) - start);
  const now = Math.floor(from + (to - from) * way);
  return `${period} ${Math.floor(now / 60)}:${String(now % 60).padStart(2, "0")}`;
}

/** How the night went, in a few words. */
export function moodOf(steps: GoalStep[]) {
  const lead = steps.map(({ score: [us, them] }) => us - them);
  const end = lead.at(-1) ?? 0;
  if (lead.every((goals) => goals > 0)) return "Led all night";
  if (end > 0 && lead.some((goals) => goals < 0)) return "Came back";
  if (end < 0)
    return lead.some((goals) => goals > 0) ? "Got away" : "Chased all night";
  return "Back and forth";
}
