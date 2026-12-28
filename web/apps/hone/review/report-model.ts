import { forGame } from "../../../../src/team/coaching/reads";
import { keyOf } from "../../../../src/team/coaching/report-key";
import type {
  Finding,
  Metric,
  ScoutProfile,
} from "../../../../src/team/coaching/topics";
import { isMetric } from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import { clubs, directGames, type Page } from "./model";

// Retain the server's priority order. A clear chance with a different outcome
// still belongs in a one-game report, but cannot justify a counter on its own.
export function tendencies(side: ScoutProfile, game?: string, lead?: Metric) {
  // A link to a specific play keeps that row at the top for this visit, even
  // when returning from a drill. Opening other rows never reshuffles the list.
  return [...forGame(side.findings, game)].sort(
    (a, b) =>
      Number(b.key === lead) - Number(a.key === lead) ||
      Number(b.hits > 0) - Number(a.hits > 0),
  );
}

export function retained(findings: Finding[]) {
  const clips = new Set<string>();
  for (const f of findings)
    for (const g of f.games) for (const c of g.clips) clips.add(c.id);
  return clips.size;
}

// Discord identifies the club independently of list order. Resolve against
// the refreshed staff projection, including the requested date and decision.
// No link opens footage or substitutes another club's report.
export function reportLink(
  data: HoneData,
  start: "scouting" | "matchups",
  ref: string,
  game?: string,
): Page {
  const [club, key, ...extra] = ref.split(".");
  const report = data.hone && data.plus ? data.evidence : undefined;
  if (start === "matchups") {
    const matches = report?.matchups.filter((m) => keyOf(m.id) === club);
    const match = matches?.length === 1 && matches[0];
    if (
      match &&
      !extra.length &&
      (key === undefined || isMetric(key)) &&
      (!game || directGames(match).some((d) => d.id === game))
    )
      return { name: "match", id: match.id, game, key };
    return { name: "match", id: "" };
  }
  if (key === "habits" && report) {
    const found = clubs(data).filter((s) => keyOf(s.id) === club);
    const one = found.length === 1 && !extra.length && found[0];
    return { name: "opponent", id: one ? one.id : "", habits: true };
  }
  const sides = report?.scouts.filter((s) => keyOf(s.id) === club);
  const side = sides?.length === 1 && sides[0];
  // Opened from the list of opponents, a report of film alone names no part.
  if (report && key === undefined && !sides?.length) {
    const found = clubs(data).filter((s) => keyOf(s.id) === club);
    if (found.length === 1 && found[0])
      return { name: "opponent", id: found[0].id };
  }
  if (side && !extra.length) {
    const rows = tendencies(side, game);
    const chosen = rows.find((f) => f.key === key);
    if (rows.length && (key === undefined || chosen))
      return {
        name: "opponent",
        id: side.id,
        game,
        key: chosen?.key,
        lead: chosen?.key,
      };
  }
  return { name: "opponent", id: "" };
}
