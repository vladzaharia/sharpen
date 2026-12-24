import {
  discWarningDismissed,
  discWarningRestored,
  FILM_AUTO,
  HONE_PLUS,
  LINEUP_METHOD_SWITCH_LABEL,
} from "../copy";
import type { Access } from "../core/access";
import { InputError } from "../model";
import {
  accountNames,
  type KnownSigns,
  namesOf,
  numbersOf,
  teamSigns,
} from "../people/facts";
import type { Actor } from "../settings";
import { teamMembership } from "./league/matching";
import { type Rank, type RankRoles, rankDetail, setOverride } from "./ranks";
import {
  lineupSettings,
  type WireMethod,
  wireOptions,
} from "./smartmatch/method";

type Sql = Pick<SqlStorage, "exec">;

export type Member = {
  personId: string;
  name: string;
  number: string;
  discordId: string | null;
  avatar: string | null;
  /** The effective rank; null when the member holds none on this team. */
  rank: Rank | null;
  /** The rank the roles alone give. */
  fromRoles: Rank | null;
  override: Rank | null;
  /** The override is a letter waiting for an account or a manager's confirmation. */
  waits: boolean;
  /** An override of someone who is no longer on the team: kept, granting nothing. */
  inactive: boolean;
  /** An account on the team: the only members a rank can be given to. */
  eligible: boolean;
  /** Why there is no rank to set. */
  reason: "account" | "role" | null;
  known: KnownSigns;
};
export type HistoryRow = { id: number; at: number; who: string; what: string };
export type TeamPage = {
  team: {
    id: string;
    name: string;
    logo_emoji_id: string | null;
    label_color: string;
  };
  administrator: boolean;
  manager: boolean;
  method: WireMethod;
  honeEnabled: boolean;
  serverHoneEnabled?: boolean;
  honePlusEnabled?: boolean;
  filmAuto?: boolean;
  lineupEnabled: boolean;
  matchPositions: boolean;
  members: Member[];
  history: HistoryRow[];
};

const ORDER: Record<string, number> = { captain: 0, alternate: 1, player: 2 };
const SWITCHES: Record<string, string> = {
  "lineup-enabled": "Lineups",
  "lineup-positions": "Position matching",
  hone: LINEUP_METHOD_SWITCH_LABEL,
  "hone-plus": HONE_PLUS,
  "film-auto": FILM_AUTO,
};
const LABEL: Record<Rank, string> = {
  captain: "Captain",
  alternate: "Alternate",
  player: "Player",
};

/**
 * The team page of one team for a C/A of that team or a manager; null for
 * anyone else, so a team a person cannot see looks like one that does not exist.
 */
export function teamPage(
  sql: Sql,
  access: Access,
  settings: RankRoles,
  actor: Actor,
  teamId: string,
): TeamPage | null {
  const team = sql
    .exec<TeamPage["team"]>(
      "SELECT id, name, logo_emoji_id, label_color FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  if (!team) return null;
  if (!access.manager) {
    const self = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id = ?",
        actor.id,
      )
      .toArray()[0];
    const mine =
      self &&
      rankDetail(sql, settings, self.person_id, teamId, actor.roles).effective;
    if (mine !== "captain" && mine !== "alternate") return null;
  }
  const candidates = new Set(
    teamMembership(sql, teamId).map((m) => m.personId),
  );
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM team_rank_overrides WHERE team_id=?",
      teamId,
    )
    .toArray())
    candidates.add(row.person_id);
  const people = new Map(
    sql
      .exec<{
        id: string;
        discord_id: string | null;
        avatar: string | null;
      }>(
        `SELECT people.id, profiles.discord_id, members.avatar
         FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
         WHERE people.merged_into IS NULL`,
      )
      .toArray()
      .map((row) => [row.id, row]),
  );
  const numbers = numbersOf(sql, [...candidates], teamId);
  const called = namesOf(sql, [...candidates]);
  const members: Member[] = [];
  const signs = teamSigns(sql, [...candidates], teamId);
  for (const personId of candidates) {
    const person = people.get(personId);
    if (!person) continue;
    const detail = rankDetail(sql, settings, personId, teamId);
    members.push({
      personId,
      name: called.get(personId) ?? "Player",
      number: numbers.get(personId) ?? "",
      discordId: person.discord_id,
      avatar: person.avatar,
      rank: detail.effective,
      fromRoles: detail.fromRoles,
      override: detail.override,
      waits: detail.waits,
      inactive: detail.override !== null && !detail.onTeam,
      eligible: detail.account && detail.onTeam,
      reason: !detail.account ? "account" : detail.onTeam ? null : "role",
      known: signs.get(personId) as KnownSigns,
    });
  }
  members.sort(
    (a, b) =>
      Number(a.inactive) - Number(b.inactive) ||
      (ORDER[a.rank ?? ""] ?? 3) - (ORDER[b.rank ?? ""] ?? 3) ||
      a.name.localeCompare(b.name),
  );
  const names = new Map(
    sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM members")
      .toArray()
      .map((row) => [row.id, row.name]),
  );
  const actors = accountNames(sql, [...names.keys()]);
  const who = (id: string) =>
    id === "migration" || id === "system"
      ? "Sharpen"
      : (actors.get(id) ?? names.get(id) ?? "Someone");
  const {
    options,
    serverHoneEnabled,
    honePlusEnabled,
    honePlusGranted,
    filmAuto,
  } = lineupSettings(sql, teamId);
  const audit = sql
    .exec<{
      id: number;
      person_id: string | null;
      subject: string;
      before: string | null;
      after: string | null;
      actor_id: string;
      at: number;
    }>(
      "SELECT id, person_id, subject, before, after, actor_id, at FROM team_audit WHERE team_id = ? AND (? OR subject NOT IN ('hone-plus','film-auto','scrimmage-link','film','film-correction','film-withdrawal')) ORDER BY at DESC, id DESC LIMIT 100",
      teamId,
      Number(honePlusGranted && access.administrator),
    )
    .toArray();
  const audited = namesOf(
    sql,
    audit.flatMap((row) => row.person_id ?? []),
  );
  const history = audit.map((row) => {
    const person = row.person_id
      ? (audited.get(row.person_id) ?? "A player")
      : "";
    const after = row.after as Rank | null;
    const setting = SWITCHES[row.subject];
    return {
      id: row.id,
      at: row.at,
      who: who(row.actor_id),
      what:
        row.subject === "rank"
          ? after
            ? `${person} set to ${LABEL[after]}`
            : `${person} back to roles`
          : row.subject === "link:team-role"
            ? "Roles changed"
            : row.subject === "link:team-channel"
              ? "Channel changed"
              : row.subject.startsWith("discipline-warning:")
                ? (row.after === "dismissed"
                    ? discWarningDismissed
                    : discWarningRestored)(person)
                : row.subject.startsWith("team-rulebook:")
                  ? "Rulebook changed"
                  : row.subject === "film" || row.subject === "scrimmage-link"
                    ? "Game film updated"
                    : row.subject === "lineup-method"
                      ? "Lineup method changed"
                      : setting
                        ? `${setting} turned ${row.after === "true" ? "on" : "off"}`
                        : "Changed",
    };
  });
  return {
    team,
    administrator: access.administrator,
    manager: access.manager,
    // The page is for the team's Captains and Alternates and managers; players never reach it.
    ...wireOptions(options),
    ...(access.administrator && { serverHoneEnabled }),
    ...(access.administrator &&
      honePlusGranted && { honePlusEnabled, filmAuto }),
    members,
    history,
  };
}

/** Sets or clears one member's rank on a team from the page; managers and administrators, audited in the caller's transaction. */
export function writeRank(
  sql: Sql,
  access: Access,
  actor: Actor,
  payload: Record<string, unknown>,
  settings: RankRoles,
) {
  const rank =
    payload.action === "team-rank-clear" || payload.action === "rank-clear"
      ? null
      : payload.rank;
  if (rank !== null && typeof rank !== "string")
    throw new InputError("Choose a rank.");
  setOverride(
    sql,
    access,
    String(payload.teamId ?? ""),
    String(payload.personId ?? ""),
    rank as Rank | null,
    actor.id,
    undefined,
    settings,
  );
}
