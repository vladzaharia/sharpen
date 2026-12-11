import { hollowSize } from "../emojis";
import { HOLLOW_CATALOG } from "../hollows";
import { opponentLogoPath } from "../team/card";
import { ownDiscipline } from "../team/discipline-own";
import { dutyOptIns } from "../team/duties";
import { teamMembership } from "../team/league/matching";
import { phoneFor, phoneSource } from "../team/phone";
import { playerPrefs } from "../team/player-prefs";
import { leagueName } from "../team/players";
import {
  ASK_EVERY,
  accessMarker,
  noAccessTeams,
  openSuggestions,
  rosterRow,
} from "../team/players-card";
import { playerKind, skaterPositions } from "../team/positions";
import { reminderLevel } from "../team/reminders";
import { scoreWords } from "../team/result";
import { lastGames, playerStats } from "../team/stats";
import { people as namesOf } from "../team/whos-in";
import {
  gameDayFlag,
  gameRow,
  gamesOf,
  type PlayerCtx,
  playerTeams,
} from "./games";
import type {
  MyTeam,
  PlayerMe,
  PlayerProfile,
  PlayerRegistration,
  StatsLine,
} from "./views";

const NO_ROLES = { captainRoleId: "", alternateRoleId: "" };

const onTeam = (ctx: PlayerCtx, teamId: string, personId: string) =>
  teamMembership(ctx.sql, teamId).some(
    (m) => m.personId === personId && (m.discord || m.league || m.manual),
  );

/** The shape of a stats line a teammate may see: no penalty minutes. */
const shown = ({ pim: _pim, ...line }: StatsLine & { pim?: number }) => line;

type LastGames = PlayerProfile["lastGames"];

/** Each game's score in the words Discord uses, its outcome and the opponent's logo. */
function withScores(ctx: PlayerCtx, games: LastGames): LastGames {
  if (!games.length) return games;
  const rows = new Map(
    gamesOf(
      ctx,
      `games.id IN (${games.map(() => "?").join(",")})`,
      ...games.map((g) => g.gameId),
    ).map((row) => [row.id, row]),
  );
  return games.map((g) => {
    const row = rows.get(g.gameId);
    const words = row ? scoreWords(row) : null;
    const gf = row?.goals_for ?? 0;
    const ga = row?.goals_against ?? 0;
    return {
      ...g,
      score: words?.text ?? null,
      result: words ? (gf === ga ? "tied" : gf > ga ? "won" : "lost") : null,
      opponentLogo: row ? opponentLogoPath(ctx.core, row) : null,
    };
  });
}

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
    lastGames: withScores(
      ctx,
      lastGames(ctx.sql, personId, 20)
        .filter((g) => shared.has(g.teamId))
        .slice(0, 5),
    ),
    nextTogether: game
      ? {
          game,
          answer: theirs && !theirs.reconfirm ? theirs.status : null,
        }
      : null,
    timeZone: ctx.zone,
    canMessage:
      personId !== me &&
      ctx.sql
        .exec("SELECT 1 FROM profiles WHERE person_id = ?", personId)
        .toArray().length > 0,
  };
}

const roleOn = (ctx: PlayerCtx, teamId: string): MyTeam["role"] => {
  const rank = ctx.rank(teamId);
  return rank === "captain" || rank === "alternate" ? rank : null;
};

/** My next scheduled game on a team of mine. */
const nextGame = (ctx: PlayerCtx) => {
  const next = gamesOf(
    ctx,
    "games.starts_at > ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id LIMIT 20",
    ctx.now,
  ).find((g) => ctx.rank(g.team_id) !== null);
  return next ? gameRow(ctx, next) : null;
};

/** The registration form's saved values and choices: every team and every hollow, as Discord's form lists them. */
function registrationOf(ctx: PlayerCtx): {
  registered: boolean;
  registration: PlayerRegistration;
} {
  const row = ctx.sql
    .exec<{
      name: string | null;
      number: string | null;
      team_id: string | null;
      team_override: string | null;
      preferred_hollow: string | null;
      registered_at: number | null;
    }>(
      `SELECT p.name, p.number, p.team_id, p.team_override, f.preferred_hollow, f.registered_at
       FROM profiles f JOIN people p ON p.id = f.person_id WHERE f.discord_id = ?`,
      ctx.actorId,
    )
    .toArray()[0];
  return {
    registered: Boolean(row?.registered_at),
    registration: {
      name: row?.name || ctx.actorName,
      number: row?.number ?? "",
      teamId: row?.team_override ? null : (row?.team_id ?? null),
      customTeam: row?.team_override ?? "",
      hollow: row?.preferred_hollow ?? null,
      teams: ctx.sql
        .exec<{ id: string; name: string }>(
          "SELECT id, name FROM teams ORDER BY name COLLATE NOCASE",
        )
        .toArray(),
      hollows: HOLLOW_CATALOG.map((h) => ({
        id: h.id,
        label: hollowSize(h.id),
      })),
    },
  };
}

/** Each team's stored logo path, for the teams listed; null when it has none. */
function teamLogos(ctx: PlayerCtx, ids: readonly string[]) {
  const logos = new Map<string, string | null>();
  if (!ids.length) return logos;
  for (const t of ctx.sql
    .exec<{ id: string; logo_emoji_id: string | null }>(
      `SELECT id, logo_emoji_id FROM teams WHERE id IN (${ids.map(() => "?").join(",")})`,
      ...ids,
    )
    .toArray())
    logos.set(
      t.id,
      t.logo_emoji_id ? `/team-logos/${t.logo_emoji_id}.png` : null,
    );
  return logos;
}

const ownPhoneSource = (sql: PlayerCtx["sql"], me: string) => {
  const { by, refused } = phoneSource(sql, me);
  return { by, refused };
};

/** Discord's link line, as data: open suggestions while nothing is linked, otherwise the teams to ask for access. */
function claimsOf(ctx: PlayerCtx, me: string) {
  const sql = ctx.sql;
  if (ctx.teamOn === false) return { leagueSuggestions: [], accessAsks: [] };
  const linked =
    sql
      .exec(
        "SELECT 1 FROM player_league_links WHERE person_id = ? AND conflict IS NULL",
        me,
      )
      .toArray().length > 0;
  if (!linked) {
    const rows = openSuggestions(sql, me).flatMap((target) => {
      const row = rosterRow(sql, target);
      return row ? [{ target, row }] : [];
    });
    const logos = teamLogos(ctx, [...new Set(rows.map((r) => r.row.team_id))]);
    const claimed = new Set(
      sql
        .exec<{ target_ref: string }>(
          "SELECT target_ref FROM link_suggestions WHERE kind = 'player-league' AND subject_id = ? AND dismissed_at IS NULL AND source = 'claim'",
          me,
        )
        .toArray()
        .map((r) => r.target_ref),
    );
    const shared = new Set(
      sql
        .exec<{ target_ref: string }>(
          "SELECT target_ref FROM link_suggestions WHERE kind = 'player-league' AND subject_id <> ? AND dismissed_at IS NULL",
          me,
        )
        .toArray()
        .map((r) => r.target_ref),
    );
    return {
      leagueSuggestions: rows.map(({ target, row }) => ({
        target,
        name: row.name,
        numeral: row.roster_number,
        teamName: row.league_team ?? "",
        league: leagueName(row.provider),
        claimed: claimed.has(target),
        contested: shared.has(target),
        logo: logos.get(row.team_id) ?? null,
      })),
      accessAsks: [],
    };
  }
  const asks = noAccessTeams(sql, me);
  const logos = teamLogos(
    ctx,
    asks.map((a) => a.team.id),
  );
  return {
    leagueSuggestions: [],
    accessAsks: asks.map(({ team }) => {
      const last = ctx.core.storage.kv.get<number>(
        accessMarker(team.id, ctx.actorId),
      );
      return {
        teamId: team.id,
        teamName: team.name,
        logo: logos.get(team.id) ?? null,
        asked: last !== undefined && ctx.now * 1000 - last < ASK_EVERY,
      };
    }),
  };
}

/** My own profile: the only payload with my penalty minutes and reliability and who set my number. No payload has a number. */
export function meView(ctx: PlayerCtx, params: { season?: string }): PlayerMe {
  const me = ctx.personId;
  const teams = playerTeams(ctx);
  const form = registrationOf(ctx);
  const logos = teamLogos(
    ctx,
    teams.map((t) => t.id),
  );
  if (!me)
    return {
      ...form,
      ...gameDayFlag(
        ctx,
        teams.map((t) => t.id),
      ),
      personId: null,
      name: ctx.actorName,
      numeral: "",
      kind: null,
      positions: [],
      leagueSuggestions: [],
      accessAsks: [],
      teams: teams.map((t) => ({
        ...t,
        role: roleOn(ctx, t.id),
        numeral: "",
        logo: logos.get(t.id) ?? null,
      })),
      phone: null,
      timeZone: ctx.zone,
      phoneSource: null,
      stats: [],
      lastGames: [],
      dutyOptIns: [],
    };
  const known = namesOf(ctx.sql).get(me);
  const ids = new Set(teams.map((t) => t.id));
  return {
    ...form,
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    personId: me,
    name: known?.name ?? ctx.actorName,
    numeral: known?.number ?? "",
    kind: playerKind(ctx.sql, me, null),
    positions: skaterPositions(ctx.sql, me, null),
    ...claimsOf(ctx, me),
    teams: teams.map((t) => ({
      ...t,
      role: roleOn(ctx, t.id),
      numeral: known?.number ?? "",
      logo: logos.get(t.id) ?? null,
    })),
    phone: phoneFor(ctx.sql, me, me, NO_ROLES),
    prefs: {
      ...playerPrefs(ctx.sql, me),
      reminders: reminderLevel(ctx.sql, me),
    },
    discipline:
      ctx.teamOn === false
        ? null
        : ownDiscipline(ctx.sql, me, ctx.now, ctx.zone),
    nextGame: nextGame(ctx),
    timeZone: ctx.zone,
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
    lastGames: withScores(ctx, lastGames(ctx.sql, me, 5)),
    dutyOptIns: dutyOptIns(ctx.sql, me).filter((d) => ids.has(d.teamId)),
  };
}
