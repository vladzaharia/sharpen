import { outcomeWord } from "../core/results";
import { hollowSize } from "../emojis";
import { HOLLOW_CATALOG } from "../hollows";
import {
  namesOf as namesById,
  nextTeam,
  numberOf,
  sameNumber,
} from "../people/facts";
import { opponentLogoPath } from "../team/card";
import { coachingView } from "../team/coaching/practice";
import { cannotContact } from "../team/contact";
import { ownDiscipline } from "../team/discipline-own";
import { testDmAvailableAtMs } from "../team/dm-messages";
import { dutyOptIns } from "../team/duties";
import { teamMembership } from "../team/league/matching";
import { messageAddress, messagesOn } from "../team/message";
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
import { playerKind, readPositions, skaterPositions } from "../team/positions";
import { reminderLevel } from "../team/reminders";
import { scoreWords } from "../team/result";
import { hasReviews, reviewsOn } from "../team/review-told";
import { honeTier, lineupSettings } from "../team/smartmatch/method";
import { lastGames, playerStats } from "../team/stats";
import { teamMarks } from "../team/team-marks";
import { people as namesOf } from "../team/whos-in";
import {
  gameDayFlag,
  gameRow,
  gamesOf,
  joiningSeason,
  type PlayerCtx,
  playerTeams,
} from "./games";
import { registrationTeams, savedRegistration } from "./registration";
import type {
  MyTeam,
  PlayerMe,
  PlayerProfile,
  PlayerTeam,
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

/** How many games a person's page goes back, on each shared team. */
const PERSON_GAMES = 10;

/** Each game's score in the words Discord uses, its outcome and the opponent's logo. */
function withScores(
  ctx: PlayerCtx,
  teams: readonly PlayerTeam[],
  games: LastGames,
): LastGames {
  if (!games.length) return games;
  const rows = new Map(
    gamesOf(
      ctx,
      { teams, includeSubAsks: true },
      "games.id IN (SELECT value FROM json_each(?))",
      JSON.stringify(games.map((g) => g.gameId)),
    ).map((row) => [row.id, row]),
  );
  const marks = teamMarks(
    ctx.sql,
    [...rows.values()].map((row) => row.opponent_team_id),
  );
  return games.map((g) => {
    const row = rows.get(g.gameId);
    const opponent = row?.opponent_team_id
      ? marks.get(row.opponent_team_id)
      : undefined;
    const words = row ? scoreWords(row) : null;
    const gf = row?.goals_for ?? 0;
    const ga = row?.goals_against ?? 0;
    return {
      ...g,
      rink: row?.rink.trim() || undefined,
      score: words?.text ?? null,
      result: words
        ? (outcomeWord(gf, ga, row?.result).toLowerCase() as
            | "won"
            | "lost"
            | "tied")
        : null,
      opponentLogo:
        opponent?.logo ?? (row ? opponentLogoPath(ctx.core, row) : null),
      opponentColor: opponent?.color ?? null,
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
  // A teammate's page says nothing of a team the two do not share.
  const shared = new Set(teams.map((t) => t.id));
  const name = namesById(ctx.sql, [personId]).get(personId);
  const on = name
    ? [...shared].map((id) => ({
        id,
        name,
        number: numberOf(ctx.sql, personId, id),
      }))
    : [];
  const soonest = on.every((one) => sameNumber(one.number, on[0]?.number ?? ""))
    ? undefined
    : nextTeam(
        ctx.sql,
        on.map((one) => one.id),
        ctx.now,
      );
  const known =
    ctx.teamOn === false
      ? namesOf(ctx.sql).get(personId)
      : (on.find((one) => one.id === soonest) ?? on[0]);
  if (!known) return null;
  const stats = playerStats(
    ctx.sql,
    me,
    personId,
    { seasonId: params.season },
    NO_ROLES,
  ).teams.filter((t) => shared.has(t.teamId));
  const next = gamesOf(
    ctx,
    { teams },
    "games.starts_at > ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id LIMIT 1",
    ctx.now,
  )[0];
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
    // A number belongs to a place, so each team says its own.
    teams: teams.map((t) => ({
      ...t,
      numeral: on.find((one) => one.id === t.id)?.number ?? "",
    })),
    stats: stats.map((t) => ({
      teamId: t.teamId,
      teamName: t.teamName,
      line: shown(t.line),
    })),
    lastGames: withScores(
      ctx,
      teams,
      // Ten of each shared team, so that one team's games never push out another's.
      teams
        .flatMap((team) =>
          lastGames(ctx.sql, personId, PERSON_GAMES, [team.id]),
        )
        .sort((a, b) => b.startsAt - a.startsAt),
    ),
    nextTogether: game
      ? {
          game,
          answer: theirs && !theirs.reconfirm ? theirs.status : null,
        }
      : null,
    timeZone: ctx.zone,
    // Only ever a yes: a refusal leaves the key out, whatever its cause.
    ...(ctx.teamOn !== false &&
    !ctx.review &&
    messageAddress(ctx.sql, ctx.actorId, me, personId)
      ? { messageable: true as const }
      : {}),
    canMessage:
      personId !== me &&
      !cannotContact(ctx.sql, me, personId) &&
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
const nextGame = (ctx: PlayerCtx, teams: readonly PlayerTeam[]) => {
  const next = gamesOf(
    ctx,
    { teams },
    "games.starts_at > ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id LIMIT 1",
    ctx.now,
  )[0];
  return next ? gameRow(ctx, next) : null;
};

/** Only players without a membership choose their own team. */
function registrationOf(
  ctx: PlayerCtx,
): Pick<PlayerMe, "registered" | "registration" | "skates"> {
  const row = savedRegistration(ctx.sql, ctx.actorId);
  const memberships =
    ctx.teamOn === false
      ? []
      : registrationTeams(ctx.sql, ctx.personId, ctx.roles ?? []);

  const savedTeam = row?.team_override ? null : (row?.team_id ?? null);
  const teamId =
    memberships.length > 1 ? null : (memberships[0]?.id ?? savedTeam);
  const clubTeams = memberships.length
    ? []
    : ctx.sql
        .exec<{ id: string; name: string }>(
          "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE",
        )
        .toArray();
  const season = joiningSeason(
    ctx,
    (memberships.length ? memberships : clubTeams).map(({ id }) => id),
  );
  return {
    registered: Boolean(row?.registered_at),
    skates:
      row?.registered_at && ctx.sharpeningOn !== false
        ? {
            preferred: row.preferred_hollow
              ? hollowSize(row.preferred_hollow)
              : null,
            current: row.current_hollow ? hollowSize(row.current_hollow) : null,
          }
        : undefined,
    registration: {
      name: row?.name || ctx.actorName,
      memberships,
      number: row?.number ?? "",
      teamId,
      customTeam: memberships.length ? "" : (row?.team_override ?? ""),
      hollow: row?.preferred_hollow ?? null,
      season,
      teams: clubTeams,
      hollows: HOLLOW_CATALOG.map((h) => ({
        id: h.id,
        label: hollowSize(h.id),
      })),
    },
  };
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
    const marks = teamMarks(
      sql,
      rows.map((r) => r.row.team_id),
    );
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
        logo: marks.get(row.team_id)?.logo ?? null,
        color: marks.get(row.team_id)?.color,
      })),
      accessAsks: [],
    };
  }
  const asks = noAccessTeams(sql, me, ctx.roles);
  const marks = teamMarks(
    ctx.sql,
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
        logo: marks.get(team.id)?.logo ?? null,
        color: marks.get(team.id)?.color,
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
  const marks = teamMarks(
    ctx.sql,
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
        ...honeTier(lineupSettings(ctx.sql, t.id)),
        numeral: "",
        logo: marks.get(t.id)?.logo ?? null,
        color: marks.get(t.id)?.color,
        jerseyColors: marks.get(t.id)?.jerseyColors,
      })),
      phone: null,
      now: ctx.now,
      timeZone: ctx.zone,
      phoneSource: null,
      stats: [],
      lastGames: [],
      dutyOptIns: [],
    };
  const choice = readPositions(ctx.sql, me);
  const testDmAvailableAt =
    ctx.teamOn === false
      ? 0
      : Math.ceil(testDmAvailableAtMs(ctx.core.storage, ctx.actorId) / 1000);
  const known = namesOf(ctx.sql).get(me);
  const numeral = numberOf(ctx.sql, me, undefined, {
    teamOn: ctx.teamOn !== false,
    roles: ctx.roles ?? [],
    now: ctx.now,
  });
  const ids = new Set(teams.map((t) => t.id));
  return {
    ...form,
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    personId: me,
    name: known?.name ?? ctx.actorName,
    numeral,
    kind: choice?.kind ?? null,
    ranking: choice?.ranking ?? null,
    ...(testDmAvailableAt > ctx.now ? { testDmAvailableAt } : {}),
    positions: skaterPositions(ctx.sql, me, null),
    ...claimsOf(ctx, me),
    teams: teams.map((t) => {
      const tier = honeTier(lineupSettings(ctx.sql, t.id));
      const view =
        tier.hone === "plus" && coachingView(ctx.sql, t.id, ctx.actorId, me);
      return {
        ...t,
        role: roleOn(ctx, t.id),
        ...tier,
        ...(view && { coachingView: view }),
        numeral: numberOf(ctx.sql, me, t.id, { teamOn: ctx.teamOn !== false }),
        logo: marks.get(t.id)?.logo ?? null,
        color: marks.get(t.id)?.color,
        jerseyColors: marks.get(t.id)?.jerseyColors,
      };
    }),
    phone: phoneFor(ctx.sql, me, me, NO_ROLES),
    prefs: {
      ...playerPrefs(ctx.sql, me, ctx.teamOn === false ? undefined : ctx.now),
      reminders: reminderLevel(ctx.sql, me),
      discordMessages: messagesOn(ctx.sql, me),
      // Left out for anybody without Hone+.
      ...(hasReviews(ctx.sql, me) && { reviews: reviewsOn(ctx.sql, me) }),
    },
    discipline:
      ctx.teamOn === false
        ? null
        : ownDiscipline(ctx.sql, me, ctx.now, ctx.zone),
    nextGame: nextGame(ctx, teams),
    now: ctx.now,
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
    lastGames: withScores(ctx, teams, lastGames(ctx.sql, me, 5)),
    dutyOptIns: dutyOptIns(ctx.sql, me).filter((d) => ids.has(d.teamId)),
  };
}
