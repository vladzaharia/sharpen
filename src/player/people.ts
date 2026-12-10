import { dutyOptIns } from "../team/duties";
import { teamMembership } from "../team/league/matching";
import { phoneSource } from "../team/phone";
import { playerKind, skaterPositions } from "../team/positions";
import { lastGames, playerStats } from "../team/stats";
import { people as namesOf } from "../team/whos-in";
import {
  gameDayFlag,
  gameRow,
  gamesOf,
  type PlayerCtx,
  playerTeams,
} from "./games";
import type { PlayerMe, PlayerProfile, StatsLine } from "./views";

const NO_ROLES = { captainRoleId: "", alternateRoleId: "" };

const onTeam = (ctx: PlayerCtx, teamId: string, personId: string) =>
  teamMembership(ctx.sql, teamId).some(
    (m) => m.personId === personId && (m.discord || m.league || m.manual),
  );

/** The shape of a stats line a teammate may see: no penalty minutes. */
const shown = ({ pim: _pim, ...line }: StatsLine & { pim?: number }) => line;

/** A person's profile; null unless it is mine or they share a team with me. Never penalty minutes, reliability or a phone. `gameDay` is about the viewer. */
export function personView(
  ctx: PlayerCtx,
  personId: string,
  params: { season?: string },
): PlayerProfile | null {
  const me = ctx.personId;
  if (!me) return null;
  const teams = playerTeams(ctx).filter(
    (t) => personId === me || onTeam(ctx, t.id, personId),
  );
  if (!teams.length) return null;
  const known = namesOf(ctx.sql).get(personId);
  if (!known) return null;
  const shared = new Set(teams.map((t) => t.id));
  const stats = playerStats(
    ctx.sql,
    me,
    personId,
    { seasonId: params.season },
    NO_ROLES,
  ).teams.filter((t) => shared.has(t.teamId));
  const next = gamesOf(
    ctx,
    "games.starts_at > ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id LIMIT 20",
    ctx.now,
  ).find((g) => shared.has(g.team_id) && ctx.rank(g.team_id) !== null);
  const game = next ? gameRow(ctx, next) : null;
  const theirs = next
    ? ctx.sql
        .exec<{ status: "in" | "maybe" | "out"; reconfirm: number }>(
          "SELECT status, reconfirm FROM availability WHERE game_id = ? AND person_id = ?",
          next.id,
          personId,
        )
        .toArray()[0]
    : undefined;
  return {
    ...gameDayFlag(
      ctx,
      playerTeams(ctx).map((t) => t.id),
    ),
    personId,
    name: known.name,
    numeral: known.number,
    kind: playerKind(ctx.sql, personId, null),
    positions: skaterPositions(ctx.sql, personId, null),
    teams,
    stats: stats.map((t) => ({
      teamId: t.teamId,
      teamName: t.teamName,
      line: shown(t.line),
    })),
    lastGames: lastGames(ctx.sql, personId, 20)
      .filter((g) => shared.has(g.teamId))
      .slice(0, 5),
    nextTogether: game
      ? {
          game,
          answer: theirs && !theirs.reconfirm ? theirs.status : null,
        }
      : null,
    canMessage:
      personId !== me &&
      ctx.sql
        .exec("SELECT 1 FROM profiles WHERE person_id = ?", personId)
        .toArray().length > 0,
  };
}

const ownPhoneSource = (sql: PlayerCtx["sql"], me: string) => {
  const { by, refused } = phoneSource(sql, me);
  return { by, refused };
};

/** My own profile: the only payload with my penalty minutes and reliability and who set my number. No payload has a number. */
export function meView(ctx: PlayerCtx, params: { season?: string }): PlayerMe {
  const me = ctx.personId;
  const teams = playerTeams(ctx);
  if (!me)
    return {
      ...gameDayFlag(
        ctx,
        teams.map((t) => t.id),
      ),
      personId: null,
      name: ctx.actorName,
      numeral: "",
      kind: null,
      positions: [],
      teams,
      phoneSource: null,
      stats: [],
      lastGames: [],
      dutyOptIns: [],
    };
  const known = namesOf(ctx.sql).get(me);
  const ids = new Set(teams.map((t) => t.id));
  return {
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    personId: me,
    name: known?.name ?? ctx.actorName,
    numeral: known?.number ?? "",
    kind: playerKind(ctx.sql, me, null),
    positions: skaterPositions(ctx.sql, me, null),
    teams,
    phoneSource: ownPhoneSource(ctx.sql, me),
    stats: playerStats(ctx.sql, me, me, { seasonId: params.season }, NO_ROLES)
      .teams.filter((t) => ids.has(t.teamId))
      .map((t) => ({
        teamId: t.teamId,
        teamName: t.teamName,
        line: { ...t.line, pim: t.line.pim ?? 0 },
        reliability: t.reliability ?? {
          answered: 0,
          of: 0,
          noShows: 0,
          played: 0,
        },
      })),
    lastGames: lastGames(ctx.sql, me, 5),
    dutyOptIns: dutyOptIns(ctx.sql, me).filter((d) => ids.has(d.teamId)),
  };
}
