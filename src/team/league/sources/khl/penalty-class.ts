import type { PenaltyClass } from "../../../evaluate";

/**
 * A penalty's class from the infraction text and minutes the league prints (design 18.5). The league publishes no class,
 * so this is inferred: the first rule that matches wins. Minutes alone do not identify the KHL length (the samples print a
 * first-period minor as 2:00 where the rulebook gives 3:00), so the text comes first.
 */
export function khlPenaltyClass(row: {
  infraction: string;
  seconds: number | null;
  player: boolean;
}): PenaltyClass {
  const text = row.infraction.toLowerCase();
  if (/\bmatch\b/.test(text)) return "match";
  if (text.includes("game misconduct")) return "game";
  if (text.includes("misconduct")) return "misconduct";
  if (text.includes("penalty shot")) return "shot";
  if (text.includes("bench minor") || !row.player) return "bench";
  if (text.includes("double minor")) return "double";
  if (text.includes("major") || text.includes("fighting")) return "major";
  switch (row.seconds) {
    case 120:
    case 180:
      return "minor";
    case 240:
    case 360:
      return "double";
    case 300:
    case 420:
      return "major";
    case 600:
      return "misconduct";
    default:
      return "unknown";
  }
}
