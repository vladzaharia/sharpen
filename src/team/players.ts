import { Temporal } from "@js-temporal/polyfill";
import { clear, confirm, leagueRef, PASSED_OVER } from "../core/links";
import { namesOf, numbersOf, spellingsOf } from "../people/facts";
import { hiddenSql, leaguePrint, showLinkedPlayer } from "./league/hidden";
import type { PersonFacts } from "./list-people";

/** The team_audit subject of a declined claim: before = the league player, actor = who declined it. */
const DECLINED = "declined:player-league";

import { NO_LEAGUE_TO_LINK, playerAdded, playerRemoved } from "../copy";
import { InputError } from "../errors";
import { sha256Hex } from "../sha256";
import { leagueLinkConfirmed, suspensionShownTo } from "./discipline";
import { openWarningPeople } from "./discipline-record";
import type { Who } from "./games";
import { teamSource } from "./league/active";
import {
  currentRoster,
  isStrongMatch,
  NAME_CLAIM,
  nameScore,
  numbersToPick,
  playerTarget,
  type RosterRow,
  teamMembership,
} from "./league/matching";
import { leagueSource, leagueSources } from "./league/source";
import { sourceOf } from "./league/sources";
import { addManualPlayer, removeManualPlayer } from "./manual-player";
import { activeMerges, teamText } from "./merge";
import { playerKind, rankedPositions, skaterPositions } from "./positions";
import { playerName } from "./whos-in";

type Sql = Pick<SqlStorage, "exec">;

/** The league's own name, for "Is this you?". */
export const leagueName = (provider: string) =>
  sourceOf(provider)?.name ?? "League";

/** The league player's readable page for that team and season (never a `/hlm/` page); null when the league has none. */
export function playerPage(
  provider: string,
  playerRef: string,
  leagueTeamRef: string,
  seasonRef: string,
): string | null {
  return (
    sourceOf(provider)?.playerPage?.(playerRef, leagueTeamRef, seasonRef) ??
    null
  );
}

export type Status =
  "conflict" | "review" | "league-only" | "not-on-league" | "ignored";
export const STATUS_FILTERS = [
  "review",
  "conflict",
  "league-only",
  "not-on-league",
  "suspended",
  "likely",
  "ignored",
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export type PlayerFilter = { team?: string; status?: string };

type TeamRef = { id: string; name: string; logo_emoji_id: string | null };
export type LeaguePlayer = {
  ref: string;
  name: string;
  number: string;
  /** Our team whose current league roster has the player. */
  teamId: string | null;
  leagueTeam: string | null;
  url: string | null;
};
export type SuggestionView = LeaguePlayer & {
  confidence: number;
  evidence: string[];
  strong: boolean;
  claim: boolean;
  /** Other people suggested for the same league player. */
  others: { personId: string; name: string }[];
  /** Someone else already linked to it. */
  holder: { personId: string; name: string } | null;
};
export type PlayerRow = Partial<PersonFacts> & {
  key: string;
  personId: string | null;
  name: string;
  number: string;
  discord: { id: string; name: string; avatar: string | null } | null;
  links: (LeaguePlayer & { conflict: string | null })[];
  suggestions: SuggestionView[];
  /** Teams whose role the person holds. */
  teams: string[];
  /** Teams whose current league roster has the person's league player. */
  leagueTeams: string[];
  positions: string;
  status: Status | null;
  suspended: boolean;
  likely: boolean;
  keep: boolean;
  /** What the Team field reads, for the Merge profiles choice. */
  team: string;
  /** Managers only: the account merged into this player, which Unlink undoes. */
  merge: { discordId: string; name: string } | null;
  history: {
    at: number;
    after: string | null;
    before: string | null;
    subject: string;
  }[];
  /** Managers only: who was passed over for which league player, by whom and when. */
  passedOver: { at: number; by: string; target: string; chosen: string }[];
  /** Someone may match this league player: a manager settles it. */
  contested: boolean;
  /** Managers only: the people who may match a contested league player. */
  candidates: { personId: string; name: string }[];
  /** Managers only: the teams this player was added to by hand and may be taken off; none for someone with a Discord account. */
  removable: { id: string; name: string }[];
};

const leads = (who: Who, teamId: string) =>
  who.rank(teamId) === "captain" || who.rank(teamId) === "alternate";

/** The teams whose players the caller may see and link: all for a manager, their own for C/A. */
export function playerTeams(sql: Sql, who: Who): TeamRef[] {
  const teams = sql
    .exec<TeamRef>(
      "SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray();
  return who.access.manager ? teams : teams.filter((t) => leads(who, t.id));
}

/** The one rule for who may open the Players page; the server and the navigation both use it. */
export function canSeePlayers(sql: Sql, who: Who) {
  return who.access.manager || playerTeams(sql, who).length > 0;
}

const positionsText = (sql: Sql, personId: string, teamId: string | null) =>
  rankedPositions(
    playerKind(sql, personId, teamId),
    skaterPositions(sql, personId, teamId),
  )
    .map((r) => r.position)
    .join(" › ");

/** The one status of a person's row, the first that applies. The People index asks here too. */
export function statusOf(facts: {
  ignored: boolean;
  readsRoster: boolean;
  conflict: boolean;
  /** Suggestions the viewer sees. */
  seen: number;
  discord: boolean;
  byHand: boolean;
  notOnLeague: boolean;
}): Status | null {
  if (facts.ignored) return "ignored";
  if (!facts.readsRoster) return null;
  if (facts.conflict) return "conflict";
  if (facts.seen) return "review";
  if (!facts.discord && !facts.byHand) return "league-only";
  return facts.notOnLeague ? "not-on-league" : null;
}

type PersonRow = {
  id: string;
  number: string;
  origin: string;
  discord_id: string | null;
  member: string | null;
  avatar: string | null;
  roles: string | null;
  team_override: string;
  team_name: string | null;
};

/**
 * The Players page (design 11.6): everyone holding a team role, every league player on a linked team's
 * current roster, and anyone with a league link or an open suggestion. Null for anyone but managers and C/A.
 */
export function playersView(
  sql: Sql,
  who: Who,
  filter: PlayerFilter = {},
  today = Temporal.Now.plainDateISO("UTC").toString(),
  /** The teams whose league source reads rosters; every team when left out. */
  rosterTeams?: ReadonlySet<string>,
) {
  if (!canSeePlayers(sql, who)) return null;
  const visibleTeams = playerTeams(sql, who);
  const mine = new Set(visibleTeams.map((t) => t.id));
  const roster = currentRoster(sql);
  const onRoster = new Map<string, RosterRow[]>();
  for (const row of roster) {
    const target = playerTarget(row.provider, row.league_ref, row.player_ref);
    onRoster.set(target, [...(onRoster.get(target) ?? []), row]);
  }
  const print = leaguePrint(sql);
  const leaguePlayer = (target: string): LeaguePlayer => {
    // A player on two rosters carries the caller's own team.
    const rows = onRoster.get(target) ?? [];
    const here =
      (!who.access.manager && rows.find((r) => mine.has(r.team_id))) || rows[0];
    if (here)
      return {
        ref: target,
        name: here.name,
        number: here.roster_number,
        teamId: here.team_id,
        leagueTeam: here.league_team,
        url: playerPage(
          here.provider,
          here.player_ref,
          here.league_team_ref,
          here.season_ref,
        ),
      };
    const ref = leagueRef("player-league", target);
    const last = sql
      .exec<{
        name: string | null;
        roster_number: string | null;
        league_team: string | null;
        league_team_ref: string | null;
        season_ref: string | null;
      }>(
        `SELECT p.name, r.roster_number, lt.name AS league_team, r.league_team_ref, r.season_ref FROM league_players p
         LEFT JOIN league_roster r ON r.provider = p.provider AND r.league_ref = p.league_ref AND r.player_ref = p.player_ref
         LEFT JOIN league_teams lt ON lt.provider = r.provider AND lt.league_ref = r.league_ref AND lt.season_ref = r.season_ref AND lt.league_team_ref = r.league_team_ref
         WHERE p.provider = ? AND p.league_ref = ? AND p.player_ref = ? ORDER BY r.last_seen DESC LIMIT 1`,
        ref.provider,
        ref.league,
        ref.player,
      )
      .toArray()[0];
    return {
      ref: target,
      ...print(
        ref.provider,
        ref.league,
        ref.player,
        last?.name ?? "",
        last?.roster_number ?? "",
      ),
      teamId: null,
      leagueTeam: last?.league_team ?? null,
      url:
        last?.league_team_ref && last.season_ref
          ? playerPage(
              ref.provider,
              ref.player,
              last.league_team_ref,
              last.season_ref,
            )
          : null,
    };
  };
  const people = sql
    .exec<PersonRow>(
      `SELECT people.id, people.number, people.origin, profiles.discord_id, members.name AS member, members.avatar, profiles.roles, people.team_override, teams.name AS team_name
       FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id LEFT JOIN teams ON teams.id = people.team_id
       WHERE people.merged_into IS NULL`,
    )
    .toArray();
  const byId = new Map(people.map((p) => [p.id, p]));
  const called = namesOf(sql);
  const display = (id: string) => called.get(id) ?? "Player";
  const roleTeams = new Map<string, string[]>();
  for (const row of sql
    .exec<{ team_id: string; role_id: string }>(
      "SELECT team_roles.team_id, team_roles.role_id FROM team_roles JOIN teams ON teams.id = team_roles.team_id AND teams.archived_at IS NULL",
    )
    .toArray())
    roleTeams.set(row.role_id, [
      ...(roleTeams.get(row.role_id) ?? []),
      row.team_id,
    ]);
  // Players added by hand are on a team without a role.
  const byHand = new Map<string, string[]>();
  for (const row of sql
    .exec<{ person_id: string; team_id: string }>(
      "SELECT team_players.person_id, team_players.team_id FROM team_players JOIN teams ON teams.id = team_players.team_id AND teams.archived_at IS NULL",
    )
    .toArray())
    byHand.set(row.person_id, [
      ...(byHand.get(row.person_id) ?? []),
      row.team_id,
    ]);
  const linkedTeams = new Set(roster.map((row) => row.team_id));
  for (const row of sql
    .exec<{ team_id: string }>(
      "SELECT DISTINCT team_id FROM available_league_links WHERE conflict IS NULL",
    )
    .toArray())
    linkedTeams.add(row.team_id);
  const links = sql
    .exec<{
      person_id: string;
      provider: string;
      league_ref: string;
      player_ref: string;
      conflict: string | null;
    }>(
      "SELECT person_id, provider, league_ref, player_ref, conflict FROM player_league_links",
    )
    .toArray();
  const holderOf = new Map(
    links.map((l) => [
      playerTarget(l.provider, l.league_ref, l.player_ref),
      l.person_id,
    ]),
  );
  const suggestions = sql
    .exec<{
      subject_id: string;
      target_ref: string;
      confidence: number;
      evidence: string;
      source: string;
    }>(
      "SELECT subject_id, target_ref, confidence, evidence, source FROM link_suggestions WHERE kind = 'player-league' AND dismissed_at IS NULL ORDER BY confidence DESC, target_ref",
    )
    .toArray()
    .filter((s) => byId.has(s.subject_id));
  const suggestedFor = new Map<string, string[]>();
  for (const s of suggestions)
    suggestedFor.set(s.target_ref, [
      ...(suggestedFor.get(s.target_ref) ?? []),
      s.subject_id,
    ]);
  const flags = new Map(
    sql
      .exec<{ subject: string; flag: string }>(
        "SELECT subject, flag FROM review_flags",
      )
      .toArray()
      .map((f) => [f.subject, f.flag]),
  );
  // Where each person's active suspensions are from; the discipline view's rule says which a C/A sees (18.12).
  const suspendedIn = new Map<string, (string | null)[]>();
  for (const r of sql
    .exec<{ person_id: string; team_id: string | null }>(
      "SELECT DISTINCT person_id, team_id FROM suspensions WHERE state = 'active'",
    )
    .toArray())
    suspendedIn.set(r.person_id, [
      ...(suspendedIn.get(r.person_id) ?? []),
      r.team_id,
    ]);
  const suspendedFor = (personId: string) =>
    (suspendedIn.get(personId) ?? []).some(
      (origin) =>
        who.access.manager ||
        visibleTeams.some((t) =>
          suspensionShownTo(
            sql,
            { person_id: personId, team_id: origin },
            t.id,
          ),
        ),
    );
  // Whose open early warnings the caller sees, by the same rule as a suspension (18.12).
  const warnedIn = new Map<string, (string | null)[]>();
  for (const r of openWarningPeople(sql, today))
    warnedIn.set(r.person_id, [
      ...(warnedIn.get(r.person_id) ?? []),
      r.team_id,
    ]);
  const likelyFor = (personId: string) =>
    (warnedIn.get(personId) ?? []).some(
      (origin) =>
        who.access.manager ||
        visibleTeams.some((t) =>
          suspensionShownTo(
            sql,
            { person_id: personId, team_id: origin },
            t.id,
          ),
        ),
    );
  const profileOf = (discordId: string) =>
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id = ?",
        discordId,
      )
      .toArray()[0]?.person_id;
  const passedOf = (personId: string) =>
    who.access.manager
      ? sql
          .exec<{
            at: number;
            actor_id: string;
            before: string;
            after: string;
          }>(
            "SELECT at, actor_id, before, after FROM team_audit WHERE person_id = ? AND subject = ? ORDER BY at DESC, id DESC LIMIT 10",
            personId,
            PASSED_OVER,
          )
          .toArray()
          .map((r) => ({
            at: r.at,
            by: byId.get(profileOf(r.actor_id) ?? "")
              ? display(profileOf(r.actor_id) ?? "")
              : r.actor_id,
            target: r.before,
            chosen: display(r.after),
          }))
      : [];
  const merges = activeMerges(sql);
  const history = (personId: string) =>
    sql
      .exec<{
        at: number;
        before: string | null;
        after: string | null;
        subject: string;
      }>(
        "SELECT at, before, after, subject FROM team_audit WHERE person_id = ? AND subject IN ('link:player-league', 'merge') ORDER BY at DESC, id DESC LIMIT 10",
        personId,
      )
      .toArray();

  const worn = numbersOf(sql);
  const rows: PlayerRow[] = [];
  const shownPeople = new Set<string>();
  for (const p of people) {
    const held = p.roles ? (JSON.parse(p.roles) as string[]) : [];
    const teams = [
      ...new Set([
        ...held.flatMap((r) => roleTeams.get(r) ?? []),
        ...(byHand.get(p.id) ?? []),
      ]),
    ];
    const mineLinks = links.filter((l) => l.person_id === p.id);
    const mineSuggestions = suggestions.filter((s) => s.subject_id === p.id);
    const passedOver = passedOf(p.id);
    const merged = merges.get(p.id);
    if (
      !teams.length &&
      !mineLinks.length &&
      !mineSuggestions.length &&
      !passedOver.length &&
      !merged
    )
      continue;
    const linked = mineLinks.map((l) => ({
      ...leaguePlayer(playerTarget(l.provider, l.league_ref, l.player_ref)),
      conflict: l.conflict,
    }));
    const suggested: SuggestionView[] = mineSuggestions.map((s) => {
      const evidence = JSON.parse(s.evidence) as string[];
      const holder = holderOf.get(s.target_ref);
      return {
        ...leaguePlayer(s.target_ref),
        confidence: s.confidence,
        evidence,
        strong: isStrongMatch(evidence),
        claim: s.source === "claim",
        others: (suggestedFor.get(s.target_ref) ?? [])
          .filter((id) => id !== p.id)
          .map((id) => ({ personId: id, name: display(id) })),
        holder:
          holder && holder !== p.id
            ? { personId: holder, name: display(holder) }
            : null,
      };
    });
    const leagueTeams = [
      ...new Set(
        linked.flatMap((l) =>
          (onRoster.get(l.ref) ?? []).map((row) => row.team_id),
        ),
      ),
    ];
    // A C/A sees people and league players of their own teams only, and nothing of anyone else's.
    const ownTeams = teams.filter((t) => mine.has(t));
    const ownLeagueTeams = leagueTeams.filter((t) => mine.has(t));
    const seen = who.access.manager
      ? suggested
      : suggested.filter((s) => s.teamId && mine.has(s.teamId));
    // A claim on a player of their team is theirs to confirm or decline, whoever the member is (6.2, D17).
    const ownClaims = seen.filter((s) => s.claim);
    if (
      !who.access.manager &&
      !ownTeams.length &&
      !ownLeagueTeams.length &&
      !ownClaims.length
    )
      continue;
    const ignored = flags.get(`person:${p.id}`) === "ignore";
    const keep = flags.get(`person:${p.id}`) === "non-league";
    // Judged on every suggestion the person has, so a C/A never settles a conflict they see only half of.
    const conflict =
      linked.some((l) => l.conflict) ||
      suggested.length > 1 ||
      suggested.some((s) => s.others.length > 0 || s.holder);
    const notOnLeague =
      !linked.length &&
      !seen.length &&
      !keep &&
      teams.some((t) => linkedTeams.has(t));
    const rosterIds = [
      ...teams,
      ...linked.map((l) => l.teamId).filter((id): id is string => !!id),
    ];
    const readsRoster =
      !rosterTeams ||
      !rosterIds.length ||
      rosterIds.some((id) => rosterTeams.has(id));
    const status = statusOf({
      ignored,
      readsRoster,
      conflict,
      seen: seen.length,
      discord: !!p.discord_id,
      byHand: byHand.has(p.id),
      notOnLeague,
    });
    shownPeople.add(p.id);
    rows.push({
      key: p.id,
      personId: p.id,
      name: display(p.id),
      number: worn.get(p.id) ?? "",
      discord:
        p.discord_id &&
        (who.access.manager || ownTeams.length || ownClaims.length)
          ? { id: p.discord_id, name: p.member ?? "", avatar: p.avatar }
          : null,
      links: who.access.manager
        ? linked
        : linked.filter((l) => l.teamId && mine.has(l.teamId)),
      suggestions: seen,
      teams: who.access.manager ? teams : ownTeams,
      leagueTeams: who.access.manager ? leagueTeams : ownLeagueTeams,
      // One team shown: that team's answer; otherwise the person's own.
      positions: positionsText(
        sql,
        p.id,
        teams.length === 1 ? (teams[0] ?? null) : null,
      ),
      team: teamText(p),
      merge:
        who.access.manager && merged
          ? { discordId: merged.discordId, name: p.member ?? "" }
          : null,
      status,
      suspended: suspendedFor(p.id),
      likely: likelyFor(p.id),
      keep,
      history: who.access.manager
        ? history(p.id)
        : history(p.id).filter(
            (h) =>
              h.subject !== "merge" &&
              [h.before, h.after].every(
                (ref) =>
                  ref === null ||
                  (onRoster.get(ref) ?? []).some((r) => mine.has(r.team_id)),
              ),
          ),
      passedOver,
      contested: false,
      candidates: [],
      removable:
        who.access.manager && !p.discord_id && !merged
          ? visibleTeams
              .filter((t) => (byHand.get(p.id) ?? []).includes(t.id))
              .map((t) => ({ id: t.id, name: t.name }))
          : [],
    });
  }
  // Someone else's name only where that person is on the page too.
  if (!who.access.manager)
    for (const row of rows)
      for (const s of row.suggestions) {
        s.others = s.others.filter((o) => shownPeople.has(o.personId));
        if (s.holder && !shownPeople.has(s.holder.personId)) s.holder = null;
      }
  // League players on a current roster nobody is linked to or this caller sees a suggestion for.
  const shownTargets = new Set(
    rows.flatMap((row) => row.suggestions.map((s) => s.ref)),
  );
  const numberOf = numbersToPick(sql);
  for (const [target, rowsOf] of onRoster) {
    if (holderOf.has(target) || shownTargets.has(target)) continue;
    const first = rowsOf[0] as RosterRow;
    if (!who.access.manager && !rowsOf.some((r) => mine.has(r.team_id)))
      continue;
    const own = rowsOf.find((r) => mine.has(r.team_id));
    const player = {
      ...leaguePlayer(target),
      number: numberOf(!who.access.manager && own ? own : first),
      ...(!who.access.manager && own
        ? { teamId: own.team_id, leagueTeam: own.league_team }
        : {}),
    };
    rows.push({
      key: `league:${target}`,
      personId: null,
      name: first.name,
      number: first.roster_number || player.number,
      discord: null,
      links: [{ ...player, conflict: null }],
      suggestions: [],
      teams: [],
      leagueTeams: [
        ...new Set(
          rowsOf
            .map((r) => r.team_id)
            .filter((t) => who.access.manager || mine.has(t)),
        ),
      ],
      positions: "",
      team: first.league_team ?? "",
      merge: null,
      status:
        flags.get(`league:${target}`) === "ignore"
          ? "ignored"
          : suggestedFor.has(target)
            ? "conflict"
            : "league-only",
      suspended: false,
      likely: false,
      keep: false,
      history: [],
      passedOver: [],
      contested: suggestedFor.has(target),
      candidates: who.access.manager
        ? (suggestedFor.get(target) ?? []).map((personId) => ({
            personId,
            name: display(personId),
          }))
        : [],
      removable: [],
    });
  }
  const team = filter.team ?? "";
  const status = filter.status ?? "";
  const shown = rows.filter((row) => {
    const on = [...row.teams, ...row.leagueTeams];
    if (team === "none" ? on.length > 0 : team && !on.includes(team))
      return false;
    if (status === "ignored") return row.status === "ignored";
    if (row.status === "ignored") return false;
    if (status === "suspended") return row.suspended;
    if (status === "likely") return row.likely;
    if (status) return row.status === status;
    return true;
  });
  shown.sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
      a.key.localeCompare(b.key),
  );
  const strong = strongMatches(rows);
  const perTeam = new Map<string, number>();
  for (const s of strong)
    perTeam.set(s.teamId ?? "", (perTeam.get(s.teamId ?? "") ?? 0) + 1);
  return {
    players: shown,
    teams: visibleTeams,
    manager: who.access.manager,
    // A filtered list can still have a server-wide action. Its exact scope and evidence travel together.
    ...(who.access.manager
      ? { matchReview: reviewMatches(strong, visibleTeams) }
      : {}),
    // Managers only: the accounts Link account can merge into a player who has none.
    accounts: who.access.manager
      ? people
          .filter(
            (p) =>
              p.discord_id &&
              ![...merges.values()].some((m) => m.discordId === p.discord_id),
          )
          .map((p) => ({
            discordId: p.discord_id as string,
            personId: p.id,
            name: display(p.id),
            number: worn.get(p.id) ?? "",
            team: teamText(p),
            // Preserve the exact references, even for players with the same name.
            leagueLinkRefs: Object.fromEntries(
              links
                .filter((l) => l.person_id === p.id)
                .map((l) => [
                  `${l.provider}:${l.league_ref}`,
                  playerTarget(l.provider, l.league_ref, l.player_ref),
                ]),
            ),
            // The league player the account is linked to in each league, which Link account would replace.
            leagueLinks: Object.fromEntries(
              links
                .filter((l) => l.person_id === p.id)
                .map((l) => [
                  `${l.provider}:${l.league_ref}`,
                  leaguePlayer(
                    playerTarget(l.provider, l.league_ref, l.player_ref),
                  ).name,
                ]),
            ),
          }))
          .sort((a, b) =>
            a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
          )
      : [],
    strong: {
      count: strong.length,
      teams: visibleTeams
        .filter((t) => perTeam.has(t.id))
        .map((t) => ({
          id: t.id,
          name: t.name,
          count: perTeam.get(t.id) ?? 0,
        })),
    },
  };
}

/** Strong suggestions without a conflict: the person's only one, nobody else's, nobody linked. */
function strongMatches(rows: PlayerRow[]) {
  return rows.flatMap((row) =>
    row.status === "review" &&
    row.personId &&
    row.suggestions.length === 1 &&
    row.suggestions[0]?.strong
      ? [
          {
            personId: row.personId,
            personName: row.name || row.discord?.name || "Player",
            personNumber: row.number,
            account: row.discord?.id ?? null,
            ...row.suggestions[0],
          },
        ]
      : [],
  );
}

/** A short revision keeps large server-wide reviews out of the write body.
 * A name, number, team or piece of evidence changing invalidates the review too. */
function reviewMatches(
  strong: ReturnType<typeof strongMatches>,
  teams: TeamRef[],
) {
  const matches = strong
    .map((s) => ({
      personId: s.personId,
      name: s.personName,
      number: s.personNumber,
      account: s.account,
      targetRef: s.ref,
      targetName: s.name,
      targetNumber: s.number,
      teamId: s.teamId,
      teamName: teams.find((team) => team.id === s.teamId)?.name ?? null,
      leagueTeam: s.leagueTeam,
      evidence: s.evidence,
      claim: s.claim,
    }))
    .sort((a, b) => a.personId.localeCompare(b.personId, "en"));
  return {
    matches,
    revision: sha256Hex(new TextEncoder().encode(JSON.stringify(matches))),
  };
}

/** The roster teams of a league player, for who may link it. */
function rosterTeams(sql: Sql, target: string) {
  return currentRoster(sql)
    .filter(
      (row) =>
        playerTarget(row.provider, row.league_ref, row.player_ref) === target,
    )
    .map((row) => row.team_id);
}
function mayLink(sql: Sql, who: Who, target: string) {
  return (
    who.access.manager ||
    rosterTeams(sql, target).some((teamId) => leads(who, teamId))
  );
}
/** A C/A links people of their own team to league players of it (D17); anyone else's link is a manager's. */
function mayLinkPerson(sql: Sql, who: Who, personId: string, target: string) {
  if (who.access.manager) return true;
  // A claim on a player of their team is the C/A's to settle, whatever the claimant holds (6.2, D17).
  const claimed = claimants(sql, target).includes(personId);
  return rosterTeams(sql, target).some(
    (teamId) =>
      leads(who, teamId) &&
      (claimed ||
        teamMembership(sql, teamId).some(
          (m) => m.personId === personId && (m.discord || m.manual),
        )),
  );
}
/** The people with an open claim (That's Me) on a league player. */
const claimants = (sql: Sql, target: string) =>
  sql
    .exec<{ subject_id: string }>(
      "SELECT subject_id FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND source = 'claim' AND dismissed_at IS NULL",
      target,
    )
    .toArray()
    .map((row) => row.subject_id);
export type ClaimOutcome = {
  personId: string;
  target: string;
  outcome: "linked" | "declined" | "passed";
};
const LINK_REFUSED =
  "Only a Captain, an Alternate or a manager of the team can link this player.";

/** Confirms a player link and settles league suspensions that waited for it (18.6). */
function link(
  sql: Sql,
  personId: string,
  target: string,
  actorId: string,
  now: number,
) {
  const ref = leagueRef("player-league", target);
  const before = sql
    .exec<{ player_ref: string }>(
      "SELECT player_ref FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
      personId,
      ref.provider,
      ref.league,
    )
    .toArray()[0]?.player_ref;
  confirm(sql, "player-league", personId, target, actorId);
  leagueLinkConfirmed(sql, ref.provider, ref.league, ref.player, now);
  // The player it replaced lost its person: its suspensions are set aside.
  if (before && before !== ref.player)
    leagueLinkConfirmed(sql, ref.provider, ref.league, before, now);
}

const PLAYER_ACTIONS = [
  "player-link",
  "player-confirm-strong",
  "player-dismiss",
  "player-unlink",
  "player-ignore",
  "player-add",
  "player-create",
  "player-remove",
  "season-link",
] as const;
export const isPlayerAction = (action: string) =>
  (PLAYER_ACTIONS as readonly string[]).includes(action);

type Item = {
  personId: string;
  targetRef?: string;
  expectedSuggestions?: unknown;
};
const stale = () =>
  new InputError("These matches changed. Review them again.", "matches");
/** An empty review is significant. A new candidate may have claimed the
 * player after the manager opened the sheet. Legacy actions omit this field. */
function checkCandidates(sql: Sql, target: string, review: unknown) {
  if (!Array.isArray(review) || !review.every((id) => typeof id === "string"))
    throw stale();
  const current = sql
    .exec<{ subject_id: string }>(
      "SELECT subject_id FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND dismissed_at IS NULL",
      target,
    )
    .toArray()
    .map((item) => item.subject_id)
    .sort();
  const expected = [...review].sort();
  if (
    current.length !== expected.length ||
    current.some((id, index) => id !== expected[index])
  )
    throw stale();
}

function items(payload: Record<string, unknown>): Item[] {
  const raw = Array.isArray(payload.items) ? payload.items : [];
  if (!raw.length || raw.length > 200) throw new InputError("Choose a player.");
  return raw.map((item) => {
    const value = (item ?? {}) as Record<string, unknown>;
    if (typeof value.personId !== "string" || !value.personId)
      throw new InputError("Choose a player.");
    return {
      personId: value.personId,
      expectedSuggestions: value.expectedSuggestions,
      ...(typeof value.targetRef === "string"
        ? { targetRef: value.targetRef }
        : {}),
    };
  });
}

const openSuggestions = (sql: Sql, personId: string) =>
  sql
    .exec<{ target_ref: string }>(
      "SELECT target_ref FROM link_suggestions WHERE kind = 'player-league' AND subject_id = ? AND dismissed_at IS NULL ORDER BY confidence DESC",
      personId,
    )
    .toArray()
    .map((row) => row.target_ref);

/** Without a named target, bulk actions must still address exactly the suggestions on screen. */
function checkedItems(sql: Sql, who: Who, payload: Record<string, unknown>) {
  const chosen = items(payload);
  for (const { personId, expectedSuggestions } of chosen) {
    if (expectedSuggestions === undefined) continue;
    if (
      !who.access.manager ||
      !Array.isArray(expectedSuggestions) ||
      !expectedSuggestions.every((target) => typeof target === "string")
    )
      throw stale();
    const current = openSuggestions(sql, personId).sort();
    const reviewed = [...expectedSuggestions].sort();
    if (
      current.length !== reviewed.length ||
      current.some((ref, index) => ref !== reviewed[index])
    )
      throw stale();
  }
  return chosen;
}

/** The open claims on a league player other than `except`'s, with the outcome they will get. */
const claimOutcomes = (
  sql: Sql,
  target: string,
  outcome: ClaimOutcome["outcome"],
  except?: string,
): ClaimOutcome[] =>
  claimants(sql, target)
    .filter((id) => id !== except)
    .map((personId) => ({ personId, target, outcome }));

const counted = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export type PlayerContext = {
  sql: Sql;
  who: Who;
  now: number;
  rosterTeams?: ReadonlySet<string>;
};

/** The Players page writes (design 11.6, API table): link, dismiss, unlink, ignore, add, Confirm N, season link. */
export function applyPlayerAction(
  { sql, who, now, rosterTeams }: PlayerContext,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const action = String(payload.action);
  const actorId = who.actorId;
  const manager = (message = "Only a manager can do this.") => {
    if (!who.access.manager) throw new InputError(message);
  };
  if (action === "season-link") {
    manager();
    return seasonLink(sql, actorId, payload);
  }
  if (action === "player-ignore") {
    manager();
    const subjects = Array.isArray(payload.subjects) ? payload.subjects : [];
    if (!subjects.length) throw new InputError("Choose a player.");
    const flag = payload.flag === "non-league" ? "non-league" : "ignore";
    for (const raw of subjects) {
      const subject = String(raw);
      if (subject.startsWith("person:")) {
        if (
          !sql
            .exec("SELECT 1 FROM people WHERE id = ?", subject.slice(7))
            .toArray().length
        )
          throw new InputError("Player not found.");
      } else if (subject.startsWith("league:")) {
        leagueRef("player-league", subject.slice(7));
        if (flag !== "ignore") throw new InputError("Choose a player.");
      } else throw new InputError("Choose a player.");
      if (payload.clear === true)
        sql.exec(
          "DELETE FROM review_flags WHERE subject = ? AND flag = ?",
          subject,
          flag,
        );
      else
        sql.exec(
          "INSERT INTO review_flags (subject, flag, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT(subject) DO UPDATE SET flag = excluded.flag, set_by = excluded.set_by, set_at = excluded.set_at",
          subject,
          flag,
          actorId,
          Date.now(),
        );
    }
    return { count: subjects.length };
  }
  if (action === "player-create") {
    const added = addManualPlayer(sql, who, now, {
      teamId: String(payload.teamId ?? ""),
      name: String(payload.name ?? ""),
      jersey: payload.jersey as string | number | null | undefined,
      kind: String(payload.kind ?? ""),
      confirm: payload.confirm === true,
    });
    return { personId: added.personId, message: playerAdded(added.name) };
  }
  if (action === "player-remove") {
    manager();
    const removed = removeManualPlayer(sql, who, now, {
      teamId: String(payload.teamId ?? ""),
      personId: String(payload.personId ?? ""),
    });
    return { message: playerRemoved(removed.name) };
  }
  if (action === "player-unlink") {
    manager();
    const personId = String(payload.personId ?? "");
    const target = String(payload.targetRef ?? "");
    const ref = leagueRef("player-league", target);
    // The link named must be the one the person holds in that league; anything else changes nothing.
    const held = sql
      .exec<{ player_ref: string }>(
        "SELECT player_ref FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
        personId,
        ref.provider,
        ref.league,
      )
      .toArray()[0]?.player_ref;
    if (held !== ref.player)
      throw new InputError(
        `${playerName(sql, personId)} is not linked to that league player.`,
      );
    clear(sql, "player-league", personId, actorId, target);
    leagueLinkConfirmed(sql, ref.provider, ref.league, ref.player, now);
    return {};
  }
  if (action === "player-add") {
    const target = String(payload.targetRef ?? "");
    const ref = leagueRef("player-league", target);
    if (!mayLink(sql, who, target))
      throw new InputError(
        "Only a Captain, an Alternate or a manager of the team can add this player.",
      );
    const holder = sql
      .exec(
        "SELECT 1 FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
        ref.provider,
        ref.league,
        ref.player,
      )
      .toArray().length;
    if (holder) throw new InputError("That league player is linked.");
    // A player someone may match is a manager's to settle; adding would pass them over.
    const candidates = claimOutcomes(sql, target, "passed");
    if (
      !who.access.manager &&
      sql
        .exec(
          "SELECT 1 FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND dismissed_at IS NULL",
          target,
        )
        .toArray().length
    )
      throw new InputError("A manager has to resolve this.");
    if (payload.expectedCandidates !== undefined) {
      manager();
      checkCandidates(sql, target, payload.expectedCandidates);
    }
    const row = currentRoster(sql).find(
      (r) => playerTarget(r.provider, r.league_ref, r.player_ref) === target,
    );
    // A league record left out is nobody to make a player of.
    const hidden = sql
      .exec(
        `SELECT 1 WHERE ${hiddenSql("?1", "?2", "?3")}`,
        ref.provider,
        ref.league,
        ref.player,
      )
      .toArray().length;
    if (!row || hidden)
      throw new InputError("That league player is not on a roster.");
    const id = crypto.randomUUID();
    sql.exec(
      "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, 'league')",
      id,
      row.name,
      row.roster_number,
    );
    link(sql, id, target, actorId, now);
    return { personId: id, claimOutcomes: candidates };
  }
  if (action === "player-dismiss") {
    let dismissed = 0;
    const outcomes: ClaimOutcome[] = [];
    for (const item of checkedItems(sql, who, payload)) {
      const targets = item.targetRef
        ? [item.targetRef]
        : openSuggestions(sql, item.personId);
      for (const target of targets) {
        if (!mayLinkPerson(sql, who, item.personId, target))
          throw new InputError(
            "Only a Captain, an Alternate or a manager of the team can do this.",
          );
        if (claimants(sql, target).includes(item.personId))
          outcomes.push({
            personId: item.personId,
            target,
            outcome: "declined",
          });
        // The decision is the person's history: who declined, whose claim, which league player, when.
        sql.exec(
          "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, ?, ?, ?, NULL, ?, ?)",
          item.personId,
          DECLINED,
          target,
          actorId,
          Date.now(),
        );
        sql.exec(
          "UPDATE link_suggestions SET dismissed_by = ?, dismissed_at = ? WHERE kind = 'player-league' AND subject_id = ? AND target_ref = ? AND dismissed_at IS NULL",
          actorId,
          Date.now(),
          item.personId,
          target,
        );
        dismissed++;
      }
    }
    return { dismissed, claimOutcomes: outcomes };
  }
  if (action === "player-link" || action === "player-confirm-strong") {
    let wanted: Item[];
    if (action === "player-link") wanted = checkedItems(sql, who, payload);
    else if (payload.expectedMatches !== undefined) {
      manager();
      const review = playersView(
        sql,
        who,
        {},
        undefined,
        rosterTeams,
      )?.matchReview;
      if (
        !review ||
        review.revision !== payload.expectedMatches ||
        !review.matches.length
      )
        throw stale();
      wanted = review.matches.map(({ personId, targetRef }) => ({
        personId,
        targetRef,
      }));
    } else {
      // The legacy command still uses the caller's own eligible suggestions.
      wanted = strongMatches(playersView(sql, who)?.players ?? []).map(
        ({ personId, ref }) => ({ personId, targetRef: ref }),
      );
    }
    // Move link: the league player's holder is unlinked first, in the same transaction.
    const move = payload.move === true;
    if (move) manager("Only a manager can move a link.");
    if (
      payload.expectedLink !== undefined ||
      payload.expectedCandidates !== undefined
    ) {
      manager();
      if (wanted.length !== 1 || !wanted[0]?.targetRef) throw stale();
      if (payload.expectedCandidates !== undefined)
        checkCandidates(sql, wanted[0].targetRef, payload.expectedCandidates);
    }
    let confirmed = 0;
    let missing = 0;
    let conflicts = 0;
    const outcomes: ClaimOutcome[] = [];
    for (const item of wanted) {
      const open = openSuggestions(sql, item.personId);
      // Without a named target, only a person's single suggestion is confirmed; a choice is never made for them.
      const target =
        item.targetRef ?? (open.length === 1 ? open[0] : undefined);
      if (!target) {
        missing++;
        continue;
      }
      if (!mayLinkPerson(sql, who, item.personId, target)) {
        // A bulk confirm passes over what is not theirs; a named link says so.
        if (action === "player-confirm-strong") {
          missing++;
          continue;
        }
        throw new InputError(LINK_REFUSED);
      }
      if (action === "player-confirm-strong" && !open.includes(target)) {
        missing++;
        continue;
      }
      const ref = leagueRef("player-league", target);
      const holder = sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
          ref.provider,
          ref.league,
          ref.player,
        )
        .toArray()[0]?.person_id;
      // The person's own player in that league: replaced only on an explicit move.
      const own = sql
        .exec<{ player_ref: string }>(
          "SELECT player_ref FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
          item.personId,
          ref.provider,
          ref.league,
        )
        .toArray()[0]?.player_ref;
      if (payload.expectedLink !== undefined) {
        const expected = payload.expectedLink as {
          holderId?: unknown;
          previous?: unknown;
          accountId?: unknown;
        } | null;
        const account = sql
          .exec<{ discord_id: string }>(
            "SELECT discord_id FROM profiles WHERE person_id = ?",
            item.personId,
          )
          .toArray()[0]?.discord_id;
        if (
          !expected ||
          expected.holderId !== (holder ?? null) ||
          expected.previous !==
            (own ? playerTarget(ref.provider, ref.league, own) : null) ||
          expected.accountId !== (account ?? null)
        )
          throw stale();
      }
      // Without a named target, a suggestion someone else also has is a conflict a person settles.
      const contested =
        !item.targetRef &&
        sql
          .exec(
            "SELECT 1 FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND subject_id <> ? AND dismissed_at IS NULL",
            target,
            item.personId,
          )
          .toArray().length > 0;
      const taken = holder !== undefined && holder !== item.personId;
      const elsewhere = own !== undefined && own !== ref.player;
      // A person somewhere else on the page is a manager's to settle.
      if (!who.access.manager) {
        const outside = sql
          .exec<{ subject_id: string }>(
            "SELECT subject_id FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND subject_id <> ? AND dismissed_at IS NULL",
            target,
            item.personId,
          )
          .toArray()
          .some((o) => !mayLinkPerson(sql, who, o.subject_id, target));
        if (outside) throw new InputError("A manager has to resolve this.");
      }
      if (contested || ((taken || elsewhere) && !move)) {
        if (wanted.length > 1 || contested) {
          conflicts++;
          continue;
        }
        if (taken)
          throw new InputError(
            who.access.manager
              ? `Linked to ${playerName(sql, holder)}.`
              : "Linked to someone else.",
          );
        throw new InputError(
          `${playerName(sql, item.personId)} is linked to another league player.`,
        );
      }
      if (taken && move) clear(sql, "player-league", holder, actorId, target);
      outcomes.push(
        ...claimOutcomes(sql, target, "passed", item.personId),
        ...(claimants(sql, target).includes(item.personId)
          ? [
              {
                personId: item.personId,
                target,
                outcome: "linked" as const,
              },
            ]
          : []),
      );
      link(sql, item.personId, target, actorId, now);
      showLinkedPlayer(sql, item.personId, leagueRef("player-league", target));
      confirmed++;
    }
    if (
      !confirmed &&
      missing &&
      wanted.length === 1 &&
      action === "player-link"
    )
      throw new InputError("That player has no suggestion.");
    const message = [
      `${counted(confirmed, "confirmed", "confirmed")}.`,
      missing
        ? `${counted(missing, "has no suggestion", "have no suggestion")}.`
        : "",
      conflicts
        ? `${counted(conflicts, "has a conflict", "have a conflict")}.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    return { confirmed, missing, conflicts, message, claimOutcomes: outcomes };
  }
  throw new InputError("Unknown action.");
}

/** Enough for years of seasons in a couple of leagues; each one can add fetches to the shared daily budget. */
const MAX_SEASON_LINKS = 12;

/** Whether the team's active (not archived) seasons, this one aside, fill the cap. */
export function seasonLinksFull(
  sql: Sql,
  teamId: string,
  provider: string,
  league: string,
  season: string,
): boolean {
  return (
    sql
      .exec<{ total: number }>(
        `SELECT COUNT(*) AS total FROM available_league_links l WHERE l.team_id = ?
           AND NOT (l.provider = ? AND l.league_ref = ? AND l.season_ref = ?)
           AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider = l.provider
             AND s.league_ref = l.league_ref AND s.season_ref = l.season_ref AND s.state = 'archived')`,
        teamId,
        provider,
        league,
        season,
      )
      .one().total >= MAX_SEASON_LINKS
  );
}

/** Links a team to a league team for a season, from a pasted league team URL or the refs (6.1); the import is planned on the next wake. */
export function seasonLink(
  sql: Sql,
  actorId: string,
  payload: Record<string, unknown>,
  options: { skipSame?: boolean } = {},
): Record<string, unknown> {
  const teamId = String(payload.teamId ?? "");
  if (
    !sql
      .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", teamId)
      .toArray().length
  )
    throw new InputError("Team not found.");
  const chosen = teamSource(sql, teamId) ?? "none";
  const input =
    typeof payload.url === "string"
      ? payload.url
      : {
          seasonRef: String(payload.seasonRef ?? ""),
          leagueTeamRef: String(payload.leagueTeamRef ?? ""),
        };
  // A team with no league takes it from the pasted link: the source whose `identify` accepts it.
  const sources =
    chosen === "none"
      ? typeof input === "string"
        ? leagueSources()
        : []
      : [leagueSource(chosen)];
  const found = sources
    .map((source) => ({ source, target: source?.identify?.(input) }))
    .find((hit) => hit.target);
  if (!sources.some((source) => source?.identify))
    throw new InputError(NO_LEAGUE_TO_LINK);
  const source = found?.source;
  const target = found?.target;
  if (
    !source ||
    !target ||
    !/^\d{1,20}$/.test(target.seasonRef) ||
    !/^\d{1,20}$/.test(target.leagueTeamRef)
  )
    throw new InputError("Paste a league team link with its season.", "url");
  const targetRef = `${source.id}:${target.leagueRef}:${target.seasonRef}:${target.leagueTeamRef}`;
  // A link the team already has is left as it is: nothing is confirmed again.
  const latest = sql
    .exec<{ ref: string }>(
      `SELECT provider || ':' || league_ref || ':' || season_ref || ':' || league_team_ref AS ref
       FROM available_league_links WHERE team_id = ? ORDER BY confirmed_at DESC LIMIT 1`,
      teamId,
    )
    .toArray()[0]?.ref;
  if (options.skipSame && latest === targetRef)
    return { targetRef, unchanged: true };
  // A new season counts against the cap; another league team for a season already linked replaces it.
  const season = [source.id, target.leagueRef, target.seasonRef] as const;
  if (seasonLinksFull(sql, teamId, ...season)) {
    // A season nothing was ever imported for (a mistyped link) gives up its place after a week.
    sql.exec(
      `DELETE FROM team_league_links WHERE team_id = ? AND confirmed_at < ? AND NOT EXISTS (
         SELECT 1 FROM league_seasons s WHERE s.provider = team_league_links.provider
           AND s.league_ref = team_league_links.league_ref AND s.season_ref = team_league_links.season_ref)`,
      teamId,
      Date.now() - 7 * 86_400_000,
    );
    if (seasonLinksFull(sql, teamId, ...season))
      throw new InputError(
        `A team links up to ${MAX_SEASON_LINKS} seasons. Archive an old one first.`,
        "url",
      );
  }
  confirm(sql, "team-league", teamId, targetRef, actorId);
  return { targetRef };
}

/** The person linked to a league player, if any. */
export function linkHolder(sql: Sql, target: string) {
  const ref = leagueRef("player-league", target);
  return sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      ref.provider,
      ref.league,
      ref.player,
    )
    .toArray()[0]?.person_id;
}

/** Whether the person may claim the league player at once (6.2); otherwise the claim waits for C/A, or for a manager when someone else may match too. */
export type ClaimResult = "linked" | "claimed" | "taken" | "contested";

/**
 * A member's That's Me or pick: only for a league player they are suggested for. Confirms at once when they
 * hold one of the roster team's roles, nobody holds the player and nobody else is suggested for it, the
 * person has no link in that league already, and the name confidence is 0.6 or more; otherwise it becomes a
 * claim. A league player more than one person may match is never claimed: nothing is linked or deleted.
 * Never links anyone but `personId`.
 */
export function claimPlayer(
  sql: Sql,
  personId: string,
  target: string,
  actor: { id: string; roles: string[] },
  now: number,
): ClaimResult {
  const offered = sql
    .exec<{ evidence: string }>(
      "SELECT evidence FROM link_suggestions WHERE kind = 'player-league' AND subject_id = ? AND target_ref = ? AND dismissed_at IS NULL",
      personId,
      target,
    )
    .toArray()[0];
  const holder = linkHolder(sql, target);
  // The slower of two members who claim at once lost its suggestion to the faster one's link.
  if (!offered && holder && holder !== personId) return "taken";
  if (!offered) throw new InputError("This control is no longer available.");
  if (holder === personId) return "linked";
  if (holder) return "taken";
  const record = () =>
    sql.exec(
      "UPDATE link_suggestions SET source = 'claim' WHERE kind = 'player-league' AND subject_id = ? AND target_ref = ?",
      personId,
      target,
    );
  const contested =
    sql
      .exec(
        "SELECT 1 FROM link_suggestions WHERE kind = 'player-league' AND target_ref = ? AND subject_id <> ? AND dismissed_at IS NULL",
        target,
        personId,
      )
      .toArray().length > 0;
  if (contested) {
    record();
    return "contested";
  }
  const ref = leagueRef("player-league", target);
  // A person's own link is replaced by a manager's move, never by a claim.
  const own = sql
    .exec(
      "SELECT 1 FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
      personId,
      ref.provider,
      ref.league,
    )
    .toArray().length;
  const rows = currentRoster(sql).filter(
    (row) =>
      playerTarget(row.provider, row.league_ref, row.player_ref) === target,
  );
  // Linking gives standing on every team that rosters the player, so each team's role is needed.
  const teams = [...new Set(rows.map((row) => row.team_id))];
  const holdsRole =
    teams.length > 0 &&
    teams.every((teamId) =>
      sql
        .exec<{ role_id: string }>(
          "SELECT role_id FROM team_roles WHERE team_id = ?",
          teamId,
        )
        .toArray()
        .some((row) => actor.roles.includes(row.role_id)),
    );
  const leagueName = rows[0]?.name ?? "";
  const score = Math.max(
    0,
    ...(spellingsOf(sql, [personId]).get(personId) ?? []).map((name) =>
      nameScore(name, leagueName),
    ),
  );
  if (holdsRole && !own && score >= NAME_CLAIM) {
    link(sql, personId, target, actor.id, now);
    return "linked";
  }
  record();
  return "claimed";
}

/** Not Me: the member's suggestion for that league player is dismissed; nothing else changes. */
export function dismissClaim(
  sql: Sql,
  personId: string,
  target: string,
  actorId: string,
) {
  leagueRef("player-league", target);
  sql.exec(
    "UPDATE link_suggestions SET dismissed_by = ?, dismissed_at = ? WHERE kind = 'player-league' AND subject_id = ? AND target_ref = ? AND dismissed_at IS NULL",
    actorId,
    Date.now(),
    personId,
    target,
  );
}

/** The open claims (That's Me) on players of the team's current league roster. */
export const openClaims = (sql: Sql, teamId: string) =>
  currentRoster(sql)
    .filter((row) => row.team_id === teamId)
    .flatMap((row) => {
      const target = playerTarget(row.provider, row.league_ref, row.player_ref);
      return claimants(sql, target).map((personId) => ({
        personId,
        target,
        player: row.name,
        number: row.roster_number,
      }));
    });
