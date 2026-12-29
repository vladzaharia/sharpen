import { ArrowUpRight } from "lucide-react";
import { PLAYER_REVIEWS } from "../../../src/copy";
import {
  count,
  forGame,
  gameDates,
  roleOf,
  unitOf,
} from "../../../src/team/coaching/reads";
import { isMetric, topics } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import { useWorkspace } from "../../workspace";
import type { Today } from "../gameday/ops";
import { useRallyQueues } from "../gameday/queues";
import { sampleScope } from "./card";
import { gameHead, iceTime, when } from "./data";
import { HoneLink, useCurrentFilmAccess } from "./entry";
import { HoneMark } from "./mark";

type Scope = Pick<Today, "guildId" | "viewer">;
type Team = Pick<Today["teams"][number], "id" | "hone" | "coaching">;
const canReviewFilm = (team: Team) =>
  team?.hone === "plus" && team.coaching !== false;

/** Both team reads carry the viewer's live coaching seat. A roster row's rank
 * describes that player and may come from an older membership sync. */
export function PlayerReport({
  team,
  today,
  roster,
  personId,
}: {
  team: Team;
  today: Scope & Pick<Today, "timeZone">;
  roster: Scope & { team: Team };
  personId: string;
}) {
  const { guild } = useWorkspace();
  const queues = useRallyQueues();
  const { viewer } = today;
  if (
    !personId ||
    !team.id ||
    !guild ||
    !canReviewFilm(team) ||
    !canReviewFilm(roster.team) ||
    roster.team.id !== team.id ||
    today.guildId !== guild ||
    roster.guildId !== guild ||
    queues.privateUnavailable ||
    queues.team !== team.id ||
    !viewer?.personId ||
    !viewer.discordId ||
    [queues.viewer, roster.viewer].some(
      (other) =>
        other?.discordId !== viewer.discordId ||
        other.personId !== viewer.personId,
    )
  )
    return null;
  return (
    <CurrentReport
      team={team.id}
      personId={personId}
      viewer={viewer.personId}
      zone={today.timeZone}
    />
  );
}

function latest(data: HoneData, personId: string) {
  const findings =
    data.evidence?.players
      ?.find((p) => p.id === personId)
      ?.findings?.filter(
        (f) =>
          isMetric(f.key) && topics[f.key].kind !== "scout" && f.games?.length,
      ) ?? [];
  const reviews = data.reviews?.filter((r) => r.personId === personId) ?? [];
  for (const date of gameDates(findings, reviews)) {
    if (!date.id || !Number.isSafeInteger(date.at) || date.at > data.now)
      continue;
    const recap = reviews.find((r) => r.gameId === date.id);
    const finding = forGame(findings, date.id).find(
      (f) =>
        (!recap || roleOf(f) === recap.role) &&
        Number.isSafeInteger(f.seen) &&
        f.seen > 0 &&
        Number.isSafeInteger(f.hits) &&
        f.hits >= 0 &&
        f.hits <= f.seen,
    );
    if (finding) return { date, finding, cue: topics[finding.key].action };
    if (recap?.plan?.after && recap.seconds > 0)
      return { date, recap, cue: recap.plan.after };
  }
}

function CurrentReport({
  team,
  personId,
  viewer,
  zone,
}: {
  team: string;
  personId: string;
  viewer: string;
  zone: string;
}) {
  const data = useCurrentFilmAccess(team, true);
  if (
    data?.practice?.self?.id !== viewer ||
    !data.practice.roster?.some((p) => p.id === personId)
  )
    return null;
  const report = latest(data, personId);
  if (!report) return null;
  const { date, cue, finding, recap } = report;
  const sample = finding && sampleScope(finding, false);
  return (
    <div className="hone-footer">
      <HoneLink
        className="hone-footer-report"
        staff
        team={team}
        section="players"
        player={personId}
        game={date.id}
      >
        <span className="hone-footer-title">
          <span>
            <span className="hone-footer-label">
              <HoneMark plus size={26} />
              {PLAYER_REVIEWS}
            </span>
            <span className="hone-footer-context">
              {gameHead(when(date.at, Date.now() / 1000, zone), date.title)}
            </span>
          </span>
          <ArrowUpRight size={18} aria-hidden />
        </span>
        <span className="hone-footer-cue">{cue}</span>
        <span className="hone-footer-stats">
          {finding && (
            <span>
              {topics[finding.key].name}, <strong>{count(finding)}</strong>{" "}
              {unitOf(finding.key, finding.seen)}
            </span>
          )}
          {sample && <span>{sample}</span>}
          {recap && <span>Video estimate, {iceTime(recap)}</span>}
        </span>
      </HoneLink>
    </div>
  );
}
