/** Ask to join a team: somebody on no team asks one team, and its Captain, Alternate or a manager answers. */

import {
  JOIN_ANSWER_REFUSAL,
  JOIN_ASK_REFUSAL,
  JOIN_LIMIT_REFUSAL,
  JOIN_ROSTER_REFUSAL,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import { confirm, leagueRef } from "../core/links";
import type { Core } from "../core/module";
import { teamLogoPath } from "../core/team-logos";
import { InputError } from "../errors";
import type { Message } from "../protocol";
import { currentCa } from "./alerts";
import { showLinkedPlayer } from "./league/hidden";
import {
  currentRoster,
  numbersToPick,
  teamMembership,
} from "./league/matching";
import { personOf } from "./positions";

type Sql = SqlStorage;
export const JOIN_DAYS = 14 * 86400;
/** After "Not accepted", the same team cannot be asked again for this long. */
export const JOIN_PAUSE = 14 * 86400;
export const JOIN_PER_DAY = 3;

export type JoinState =
  "asked" | "taken-back" | "accepted" | "not-accepted" | "run-out" | "on-team";
export type JoinRow = {
  id: string;
  person_id: string;
  team_id: string;
  asked_at: number;
  state: JoinState;
};
/** What a caller may do, from `gameWho`. */
export type JoinWho = {
  access: { manager: boolean };
  actorId: string;
  rank: (teamId: string) => unknown;
};

export const joinPostId = (id: string) => `join:${id}`;

export const findJoin = (sql: Sql, id: string) =>
  sql
    .exec<JoinRow>("SELECT * FROM join_requests WHERE id = ?", id)
    .toArray()[0];

/** The Workshop asks even when the team module never installed the table. */
const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='join_requests'",
    )
    .toArray().length > 0;

const openJoins = (sql: Sql) =>
  installed(sql)
    ? sql
        .exec<JoinRow>(
          "SELECT * FROM join_requests WHERE state = 'asked' ORDER BY asked_at, id",
        )
        .toArray()
    : [];

/** The open requests whose message in the team's thread was never planned. */
export const joinsToPost = (sql: Sql) =>
  installed(sql)
    ? sql
        .exec<JoinRow>(
          "SELECT * FROM join_requests WHERE state = 'asked' AND NOT EXISTS (SELECT 1 FROM posts WHERE posts.id = 'join:' || join_requests.id)",
        )
        .toArray()
    : [];

export const joinAnswerPrefix = "join-answer:";

const accountOf = (sql: Sql, personId: string) =>
  sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id;

/** Asked of `person_blocks` by the two Discord ids, so a person without a profile row is not missed. */
const blocked = (sql: Sql, one: string, other: string) =>
  sql
    .exec(
      "SELECT 1 FROM person_blocks WHERE (owner = ? AND target = ?) OR (owner = ? AND target = ?)",
      one,
      other,
      other,
      one,
    )
    .toArray().length > 0;

/**
 * What an answered request still says to its asker, or nothing: an account that left or is
 * gone, a block since, a team that is over, or a yes to a team they are no longer on.
 */
export function joinedSince(core: Core, id: string) {
  const sql = core.storage.sql;
  const row = installed(sql) ? findJoin(sql, id) : undefined;
  if (row?.state !== "accepted" && row?.state !== "not-accepted") return;
  const account = accountOf(sql, row.person_id);
  const answerer = sql
    .exec<{ by: string | null }>(
      "SELECT answered_by AS by FROM join_requests WHERE id = ?",
      id,
    )
    .toArray()[0]?.by;
  const by = answerer ? (accountOf(sql, answerer) ?? answerer) : undefined;
  const team = liveTeam(sql, row.team_id);
  const yes = row.state === "accepted";
  if (
    !team ||
    !account ||
    gone(sql, account) ||
    joinHeld(core, row) ||
    (by && blocked(sql, account, by)) ||
    (yes &&
      !teamMembership(sql, row.team_id).some(
        (m) => m.personId === row.person_id,
      ))
  )
    return;
  return { team, personId: row.person_id, yes };
}

/** A request with a block between its asker and a Captain or Alternate of the team reaches nobody. */
export function joinHeld(core: Core, row: JoinRow): boolean {
  const asker = accountOf(core.storage.sql, row.person_id);
  return (
    !!asker &&
    currentCa(core, row.team_id).some((ca) =>
      blocked(core.storage.sql, asker, ca.discordId),
    )
  );
}

/** Ends an open request. The first end counts: an ended request is never changed. */
function end(
  sql: Sql,
  id: string,
  state: Exclude<JoinState, "asked">,
  now: number,
  by: string | null = null,
) {
  const written = sql.exec(
    "UPDATE join_requests SET state = ?, answered_by = ?, answered_at = ?, version = version + 1 WHERE id = ? AND state = 'asked'",
    state,
    by,
    now,
    id,
  ).rowsWritten;
  if (!written) return;
  // A message not yet sent stops; a sent one is edited.
  sql.exec(
    "UPDATE posts SET active = 0 WHERE id = ? AND message_id IS NULL",
    joinPostId(id),
  );
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE id = ?",
    joinPostId(id),
  );
}

const gone = (sql: Sql, discordId: string) =>
  sql
    .exec(
      "SELECT 1 FROM members WHERE id = ? AND (left_at IS NOT NULL OR gone_at IS NOT NULL)",
      discordId,
    )
    .toArray().length > 0;

const onTeam = (sql: Sql, personId: string) =>
  sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some((team) =>
      teamMembership(sql, team.id).some((m) => m.personId === personId),
    );

const liveTeam = (sql: Sql, teamId: string) =>
  sql
    .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
      "SELECT id, name, logo_emoji_id FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];

/** Ends every request whose time, asker or team is over, or whose asker is on the team
 * already. Every read and action starts here. */
export function settleJoins(sql: Sql, now: number) {
  for (const row of openJoins(sql)) {
    const asker = accountOf(sql, row.person_id);
    if (
      teamMembership(sql, row.team_id).some((m) => m.personId === row.person_id)
    )
      end(sql, row.id, "on-team", now);
    else if (
      row.asked_at + JOIN_DAYS <= now ||
      !asker ||
      gone(sql, asker) ||
      !liveTeam(sql, row.team_id) ||
      onTeam(sql, row.person_id)
    )
      end(sql, row.id, "run-out", now);
  }
}

/** Sharpen left the server: nothing stays open. */
export function endAllJoins(sql: Sql, now: number) {
  for (const row of openJoins(sql)) end(sql, row.id, "run-out", now);
}

type Asker = { id: string; account: string };
type Accounts = NonNullable<NonNullable<Core["env"]>["ACCOUNTS"]>;

/** An account asked to be deleted is kept in the accounts database, which the server only reads. */
async function askedToGo(accounts: Accounts, askers: readonly Asker[]) {
  const found: Asker[] = [];
  for (let i = 0; i < askers.length; i += 50) {
    const part = askers.slice(i, i + 50);
    const { results } = await accounts
      .prepare(
        `SELECT discord_id FROM account_deletions WHERE discord_id IN (${part.map(() => "?").join(",")})`,
      )
      .bind(...part.map((r) => r.account))
      .all<{ discord_id: string }>();
    const deleted = new Set(results.map((r) => r.discord_id));
    found.push(...part.filter((asker) => deleted.has(asker.account)));
  }
  return found;
}

export async function endDeletedJoins(core: Core, now: number) {
  const sql = core.storage.sql;
  const accounts = core.env?.ACCOUNTS;
  if (!accounts) return;
  const open = openJoins(sql).flatMap((row) => {
    const account = accountOf(sql, row.person_id);
    return account ? [{ id: row.id, account }] : [];
  });
  for (const { id } of await askedToGo(accounts, open))
    end(sql, id, "run-out", now);
}

const ANSWER_WAIT_MS = 5 * 60_000;

/**
 * Before delivery: an answer to an account that asked to be deleted is dropped. One nobody could look up
 * waits five minutes, so none goes out unread. It never fails: the team's own work comes after it.
 */
export async function readUnsentAnswers(core: Core) {
  const sql = core.storage.sql;
  const accounts = core.env?.ACCOUNTS;
  if (!accounts) return;
  const unsent = () =>
    sql
      .exec<Asker>(
        "SELECT id, user_id AS account FROM notices WHERE id LIKE ? AND next_attempt <= ?",
        `${joinAnswerPrefix}%`,
        Date.now(),
      )
      .toArray();
  const read = new Set<string>();
  const waiting = unsent();
  if (!waiting.length) return;
  try {
    for (const { id } of await askedToGo(accounts, waiting))
      sql.exec("DELETE FROM notices WHERE id = ?", id);
    for (const { id } of waiting) read.add(id);
  } catch {
    console.error(JSON.stringify({ event: "join_answers_unread" }));
  }
  // Also one that was queued while the accounts were being read.
  for (const { id } of unsent())
    if (!read.has(id))
      sql.exec(
        "UPDATE notices SET next_attempt = ? WHERE id = ?",
        Date.now() + ANSWER_WAIT_MS,
        id,
      );
}

/** The asker's view: the teams by name and logo, and their own request. Nothing about who answered or why. */
export function joinView(sql: Sql, personId: string, now: number) {
  const mine = sql
    .exec<JoinRow>(
      "SELECT * FROM join_requests WHERE person_id = ? ORDER BY asked_at DESC, rowid DESC",
      personId,
    )
    .toArray();
  const open = mine.find((row) => row.state === "asked");
  const last = open ?? mine[0];
  const paused = new Set(
    sql
      .exec<{ team_id: string }>(
        "SELECT team_id FROM join_requests WHERE person_id = ? AND state = 'not-accepted' AND answered_at > ?",
        personId,
        now - JOIN_PAUSE,
      )
      .toArray()
      .map((row) => row.team_id),
  );
  const eligible = !onTeam(sql, personId);
  return {
    teams: eligible
      ? sql
          .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
            "SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL ORDER BY name",
          )
          .toArray()
          .map((team) => ({
            id: team.id,
            name: team.name,
            logo: teamLogoPath(team.logo_emoji_id),
            canAsk: !open && !paused.has(team.id),
          }))
      : [],
    request:
      eligible && last
        ? {
            id: last.id,
            team: last.team_id,
            state: last.state,
            askedAt: last.asked_at,
          }
        : null,
  };
}

export function askToJoin(
  sql: Sql,
  personId: string,
  discordRoles: string[],
  teamId: unknown,
  now: number,
) {
  settleJoins(sql, now);
  const holdsRole = sql
    .exec<{ role_id: string }>(
      "SELECT team_roles.role_id AS role_id FROM team_roles JOIN teams ON teams.id = team_roles.team_id WHERE archived_at IS NULL",
    )
    .toArray()
    .some((row) => discordRoles.includes(row.role_id));
  if (
    typeof teamId !== "string" ||
    !liveTeam(sql, teamId) ||
    holdsRole ||
    onTeam(sql, personId)
  )
    throw new InputError(JOIN_ASK_REFUSAL);
  const open = sql
    .exec<JoinRow>(
      "SELECT * FROM join_requests WHERE person_id = ? AND state = 'asked'",
      personId,
    )
    .toArray()[0];
  if (open) {
    if (open.team_id === teamId) return;
    throw new InputError(JOIN_ASK_REFUSAL);
  }
  const count = (where: string, ...values: (string | number)[]) =>
    sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM join_requests WHERE person_id = ? AND ${where}`,
        personId,
        ...values,
      )
      .one().n;
  if (
    count(
      "team_id = ? AND state = 'not-accepted' AND answered_at > ?",
      teamId,
      now - JOIN_PAUSE,
    )
  )
    throw new InputError(JOIN_ASK_REFUSAL);
  if (count("asked_at > ?", now - 86400) >= JOIN_PER_DAY)
    throw new InputError(JOIN_LIMIT_REFUSAL);
  sql.exec(
    "INSERT INTO join_requests (id, person_id, team_id, asked_at) VALUES (?, ?, ?, ?)",
    crypto.randomUUID(),
    personId,
    teamId,
    now,
  );
}

/** Only the asker's own request. A second press, or one after an answer, changes nothing. */
export function takeBack(sql: Sql, personId: string, id: unknown, now: number) {
  settleJoins(sql, now);
  const row = typeof id === "string" ? findJoin(sql, id) : undefined;
  if (!row || row.person_id !== personId)
    throw new InputError(JOIN_ASK_REFUSAL);
  end(sql, row.id, "taken-back", now);
}

/** A manager, or a Captain or Alternate of that team who is still on it. */
const answersFor = (core: Core, who: JoinWho, teamId: string) => {
  if (who.access.manager) return true;
  const rank = who.rank(teamId);
  const personId = personOf(core.storage.sql, who.actorId);
  return (
    (rank === "captain" || rank === "alternate") &&
    teamMembership(core.storage.sql, teamId).some(
      (m) => m.personId === personId,
    )
  );
};

/** Whether this caller sees this open request at all. */
const shownTo = (core: Core, who: JoinWho, row: JoinRow) => {
  const asker = accountOf(core.storage.sql, row.person_id);
  return (
    !joinHeld(core, row) &&
    !(asker && blocked(core.storage.sql, asker, who.actorId))
  );
};

export function askerFace(sql: Sql, personId: string) {
  const account = accountOf(sql, personId);
  const member = account
    ? sql
        .exec<{ name: string; avatar: string | null }>(
          "SELECT name, avatar FROM members WHERE id = ?",
          account,
        )
        .toArray()[0]
    : undefined;
  return {
    name: member?.name ?? "",
    avatar:
      account && member?.avatar
        ? `/avatars/${account}/${member.avatar}.png`
        : null,
  };
}

/** Roster entries of a team that belong to nobody. Only a manager is offered one. */
const freeEntries = (sql: Sql, teamId: string) => {
  const numberOf = numbersToPick(sql);
  return currentRoster(sql)
    .filter(
      (r) =>
        r.team_id === teamId &&
        !sql
          .exec(
            "SELECT 1 FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
            r.provider,
            r.league_ref,
            r.player_ref,
          )
          .toArray().length,
    )
    .map((r) => ({
      ref: `${r.provider}:${r.league_ref}:${r.player_ref}`,
      name: r.name,
      number: numberOf(r),
    }));
};

/** The open requests a caller may answer. `teamId` narrows them to one team. */
export function openRequests(
  core: Core,
  who: JoinWho,
  teamId: string | null,
  now: number,
) {
  const sql = core.storage.sql;
  settleJoins(sql, now);
  if (
    teamId
      ? !liveTeam(sql, teamId) || !answersFor(core, who, teamId)
      : !who.access.manager
  )
    throw new InputError(JOIN_ANSWER_REFUSAL);
  return openJoins(sql)
    .filter((row) => !teamId || row.team_id === teamId)
    .filter((row) => shownTo(core, who, row))
    .map((row) => ({
      id: row.id,
      team: row.team_id,
      teamName: liveTeam(sql, row.team_id)?.name ?? "",
      askedAt: row.asked_at,
      ...askerFace(sql, row.person_id),
      ...(who.access.manager ? { roster: freeEntries(sql, row.team_id) } : {}),
    }));
}

/**
 * Answers a request, inside one transaction with the caller's rank. The first answer counts:
 * a later press gets it back and changes nothing.
 */
export function answerJoin(
  core: Core,
  who: JoinWho,
  input: { id?: unknown; accept?: unknown; roster?: unknown },
  now: number,
): { state: JoinState; team: string } {
  const sql = core.storage.sql;
  settleJoins(sql, now);
  const row =
    typeof input.id === "string" ? findJoin(sql, input.id) : undefined;
  if (
    !row ||
    typeof input.accept !== "boolean" ||
    !answersFor(core, who, row.team_id) ||
    !shownTo(core, who, row)
  )
    throw new InputError(JOIN_ANSWER_REFUSAL);
  if (row.state !== "asked") return { state: row.state, team: row.team_id };
  const roster = input.roster ?? null;
  if (roster !== null) {
    if (
      !input.accept ||
      !who.access.manager ||
      !freeEntries(sql, row.team_id).some((entry) => entry.ref === roster)
    )
      throw new InputError(JOIN_ROSTER_REFUSAL);
    const [provider, league] = String(roster).split(":");
    // A person already linked in this league keeps that entry: two are never joined.
    if (
      sql
        .exec(
          "SELECT 1 FROM player_league_links WHERE person_id = ? AND provider = ? AND league_ref = ?",
          row.person_id,
          provider,
          league,
        )
        .toArray().length
    )
      throw new InputError(JOIN_ROSTER_REFUSAL);
    confirm(sql, "player-league", row.person_id, String(roster), who.actorId);
    showLinkedPlayer(
      sql,
      row.person_id,
      leagueRef("player-league", String(roster)),
    );
  }
  end(
    sql,
    row.id,
    input.accept ? "accepted" : "not-accepted",
    now,
    personOf(sql, who.actorId) ?? who.actorId,
  );
  if (input.accept)
    sql.exec(
      "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, ?, ?)",
      row.team_id,
      row.person_id,
      who.actorId,
      now,
    );
  // The asker hears it from here, whoever answered and where. Built when it is sent.
  const asker = accountOf(sql, row.person_id);
  if (asker)
    enqueueNotice(core.storage, {
      id: `${joinAnswerPrefix}${row.id}`,
      userId: asker,
      message: {} as Message,
      ring: input.accept ? "dm.joined" : "dm.linked",
      startsAt: null,
      module: "team",
    });
  return {
    state: input.accept ? "accepted" : "not-accepted",
    team: row.team_id,
  };
}

/** A wrongly accepted person can be removed again while no team role or league entry keeps them on the team. */
export const joinedByRequest = (
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
  personId: string,
) =>
  sql
    .exec(
      "SELECT 1 FROM join_requests WHERE team_id = ? AND person_id = ? AND state = 'accepted'",
      teamId,
      personId,
    )
    .toArray().length > 0 &&
  !teamMembership(sql as Sql, teamId).some(
    (m) => m.personId === personId && (m.discord || m.league),
  );

/** When the alarm comes for open requests: at their end, and hourly for a left or deleted account. */
export function joinWakes(sql: Sql, now: number): number[] {
  const open = openJoins(sql);
  return open.length
    ? [Math.min(now + 3600, ...open.map((r) => r.asked_at + JOIN_DAYS)) * 1000]
    : [];
}
