import {
  groupFindings,
  roleOf,
  teamReads,
} from "../../../../src/team/coaching/reads";
import {
  type Finding,
  isRisk,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneGame } from "../../../../src/team/coaching/view";
import { activeSheet } from "../../../../src/training/away/session";
import { nextSet } from "../../../../src/training/away/workout";
import { clubDay } from "../club-zone";
import type { HubData } from "../data";
import { ownShifts } from "../one/own-film";

/** The habit that went well least often. One that went well every time needs no work. */
export function toWorkOn(
  findings: readonly Finding[] = [],
  role: "goalie" | "skater" = "skater",
) {
  const share = ({ hits, seen }: Finding) => hits / seen;
  return findings
    .filter(
      (f) =>
        roleOf(f) === role &&
        topics[f.key].kind !== "scout" &&
        !isRisk(f.key) &&
        f.hits < f.seen,
    )
    .toSorted((a, b) => share(a) - share(b) || b.seen - a.seen)[0];
}

/** The newest date of a habit that still has a clip. */
export const shownOn = ({ games }: Finding) =>
  games.filter(({ clips }) => clips.length).toSorted((a, b) => b.at - a.at)[0];

/** The team's own habit, from what the group may see. */
export const ofTeam = (data: HubData) =>
  toWorkOn(teamReads(groupFindings(data.evidence)));

/** The player with the newest clip, and what to work on in it. */
export function newestPlayer({ evidence, practice }: HubData) {
  const all = (evidence?.players ?? []).flatMap(({ id, findings }) => {
    const player = practice.roster?.find((p) => p.id === id);
    const seen = findings.flatMap((finding) => {
      const game = shownOn(finding);
      return game && topics[finding.key].kind !== "scout"
        ? [{ finding, game }]
        : [];
    });
    if (!player || !seen.length) return [];
    const last = Math.max(...seen.map(({ game }) => game.at));
    const [found] = seen
      .filter(({ game }) => game.at === last)
      .toSorted(
        (a, b) =>
          a.finding.hits / a.finding.seen - b.finding.hits / b.finding.seen,
      );
    return found ? [{ player, ...found }] : [];
  });
  return all.toSorted((a, b) => b.game.at - a.game.at)[0];
}

/** The reader's newest scrimmage, until a clip is newer or of the same day. */
export function newScrimmage(data: HubData, clipAt?: number) {
  const [film] = ownShifts(data, { kind: "personal" });
  if (!film) return;
  const at = film.session.startsAt;
  const seen =
    clipAt !== undefined && (clipAt >= at || clubDay(clipAt) === clubDay(at));
  return seen ? undefined : film;
}

/** Whether there is film of a date, and whether anything was made of it yet. */
export function reviewed(data: HubData, staff: boolean, { id }: HoneGame) {
  const { evidence, practice, replays, reviews } = data;
  const seen = [
    ...(evidence?.team ?? []),
    ...(staff ? (evidence?.group ?? []) : (evidence?.personal ?? [])),
  ].some(({ games }) => games.some((game) => game.id === id));
  const own = reviews?.some(
    (r) => r.gameId === id && (staff || r.personId === practice.self?.id),
  );
  if (seen || own) return true;
  return replays?.some(({ game }) => game === id) ? false : undefined;
}

/** A workout left in the middle, and where in it one stands. */
export function startedWorkout({ practice }: Pick<HubData, "practice">) {
  const active = practice.strength?.active;
  if (!active) return;
  const sheet = activeSheet(active);
  const next = sheet && active.done > 0 ? nextSet(sheet) : undefined;
  return next
    ? `Set ${next.n} of ${next.line.sets.length}`
    : active.paused === undefined
      ? "Started"
      : "Paused";
}
