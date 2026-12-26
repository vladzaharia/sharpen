import { ASK_FOR_ACCESS, NOT_ME, THATS_ME } from "../copy";
import type { Core, ProfileSection } from "../core/module";
import { escapeMarkdown } from "../discord-layout";
import { jerseyEmoji, textEmoji } from "../emojis";
import { leaguePrint } from "./league/hidden";
import { currentRoster, playerTarget, type RosterRow } from "./league/matching";
import { leagueName, playerPage } from "./players";

type Sql = Pick<SqlStorage, "exec">;
export type Team = {
  id: string;
  name: string;
  logo_emoji_id: string | null;
  logo_emoji_name: string | null;
};

export const teamOf = (sql: Sql, teamId: string) =>
  sql
    .exec<Team>(
      "SELECT id, name, logo_emoji_id, logo_emoji_name FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
export const logo = (team: Team | undefined) =>
  team?.logo_emoji_id
    ? `<:${team.logo_emoji_name ?? "team"}:${team.logo_emoji_id}>`
    : textEmoji("team");
export const jersey = (number: string, name: string) =>
  [jerseyEmoji(number), escapeMarkdown(name)].filter(Boolean).join(" ");

/** The server id segment of a league player: `khl.9941.900001` (server subjects carry no colons). */
export const serverSubject = (target: string) => target.replaceAll(":", ".");
export const fromServerSubject = (subject: string) =>
  subject.replaceAll(".", ":");

/** The current roster row of a league player, for its team, number and page. */
export const rosterRow = (sql: Sql, target: string): RosterRow | undefined =>
  currentRoster(sql).find(
    (row) =>
      playerTarget(row.provider, row.league_ref, row.player_ref) === target,
  );

export function leagueButton(row: RosterRow) {
  const url = playerPage(
    row.provider,
    row.player_ref,
    row.league_team_ref,
    row.season_ref,
  );
  return url
    ? [{ type: 2 as const, style: 5 as const, label: "League profile", url }]
    : [];
}

/** `:blue: Kraken Blue roster · :n17: Jane Doe` and the league's name. */
export function playerLines(sql: Sql, row: RosterRow) {
  return [
    `${logo(teamOf(sql, row.team_id))} ${escapeMarkdown(row.league_team ?? "League")} roster · ${jersey(row.roster_number, row.name)}`,
    `${textEmoji("league")} ${leagueName(row.provider)}`,
  ];
}

export const openSuggestions = (sql: Sql, personId: string) =>
  sql
    .exec<{ target_ref: string }>(
      "SELECT target_ref FROM link_suggestions WHERE kind = 'player-league' AND subject_id = ? AND dismissed_at IS NULL ORDER BY confidence DESC, target_ref",
      personId,
    )
    .toArray()
    .map((row) => row.target_ref)
    .filter((target) => rosterRow(sql, target));

/** Teams whose current league roster has the person's linked player while they hold none of its roles (D17). */
export function noAccessTeams(
  sql: Sql,
  personId: string,
  liveRoles?: readonly string[],
) {
  const held = new Set(
    liveRoles ??
      (JSON.parse(
        sql
          .exec<{ roles: string }>(
            "SELECT roles FROM profiles WHERE person_id = ?",
            personId,
          )
          .toArray()[0]?.roles ?? "[]",
      ) as string[]),
  );
  const linked = new Set(
    sql
      .exec<{ ref: string }>(
        "SELECT provider || ':' || league_ref || ':' || player_ref AS ref FROM player_league_links WHERE person_id = ? AND conflict IS NULL",
        personId,
      )
      .toArray()
      .map((row) => row.ref),
  );
  const teams = new Map<string, RosterRow>();
  for (const row of currentRoster(sql))
    if (linked.has(playerTarget(row.provider, row.league_ref, row.player_ref)))
      teams.set(row.team_id, row);
  return [...teams].flatMap(([teamId, row]) => {
    const roles = sql
      .exec<{ role_id: string }>(
        "SELECT role_id FROM team_roles WHERE team_id = ?",
        teamId,
      )
      .toArray();
    const team = teamOf(sql, teamId);
    return team && roles.length > 0 && !roles.some((r) => held.has(r.role_id))
      ? [{ team, row }]
      : [];
  });
}

/** A member may ask a team's Captains and Alternates for access once per this long. */
export const ASK_EVERY = 7 * 24 * 60 * 60 * 1000;
export const accessMarker = (teamId: string, discordId: string) =>
  `access-asked:${teamId}:${discordId}`;

/** The link line of the profile card (design 12) and, under D17, each team line without access. */
export function linkSection(core: Core, personId: string): ProfileSection {
  const sql = core.storage.sql;
  const lines: string[] = [];
  const buttons: ProfileSection["buttons"] = [];
  const linked = sql
    .exec<{ provider: string; league_ref: string; player_ref: string }>(
      "SELECT provider, league_ref, player_ref FROM player_league_links WHERE person_id = ? AND conflict IS NULL ORDER BY confirmed_at DESC",
      personId,
    )
    .toArray();
  if (linked.length) {
    for (const link of linked) {
      const target = playerTarget(
        link.provider,
        link.league_ref,
        link.player_ref,
      );
      const row = rosterRow(sql, target);
      const player = sql
        .exec<{ name: string }>(
          "SELECT name FROM league_players WHERE provider = ? AND league_ref = ? AND player_ref = ?",
          link.provider,
          link.league_ref,
          link.player_ref,
        )
        .toArray()[0];
      const name =
        row?.name ??
        leaguePrint(sql)(
          link.provider,
          link.league_ref,
          link.player_ref,
          player?.name ?? "",
        ).name;
      if (!name) continue;
      lines.push(
        `${textEmoji("link_linked")} **League:** ${escapeMarkdown(name)}, ${leagueName(link.provider)}`,
      );
    }
    for (const { team } of noAccessTeams(sql, personId)) {
      lines.push(
        `${logo(team)} ${escapeMarkdown(team.name)} · No Discord team role`,
      );
      // One Ask for Access fits the card; a second team waits until the first is answered.
      if (!buttons.length)
        buttons.push({
          type: 2,
          style: 2,
          label: ASK_FOR_ACCESS,
          custom_id: `tm:me:${team.id}:ask-access`,
        });
    }
    return { lines, buttons };
  }
  // A league player whose id the control grammar cannot carry gets no buttons it could not route.
  const targets = openSuggestions(sql, personId).filter((t) =>
    /^[0-9a-z._-]{1,40}$/.test(serverSubject(t)),
  );
  const [only] = targets;
  if (targets.length === 1 && only) {
    const row = rosterRow(sql, only) as RosterRow;
    lines.push(`${textEmoji("link_suggested")} Is this you?`);
    lines.push(...playerLines(sql, row).slice(0, 1));
    buttons.push(
      {
        type: 2,
        style: 1,
        label: THATS_ME,
        custom_id: `tm:me:${serverSubject(only)}:claim`,
      },
      {
        type: 2,
        style: 2,
        label: NOT_ME,
        custom_id: `tm:me:${serverSubject(only)}:not-me`,
      },
      ...leagueButton(row),
    );
  } else if (targets.length > 1) {
    lines.push(`${textEmoji("link_unlinked")} Not linked to the league`);
    buttons.push({
      type: 2,
      style: 2,
      label: "Is this me?",
      custom_id: "tm:me:-:link",
    });
  }
  return { lines, buttons };
}
