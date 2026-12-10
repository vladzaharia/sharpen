import { InputError } from "../errors";
import { registeredAnswers } from "./availability";
import type { Who } from "./games";
import { leagueRoster } from "./league/matching";
import { boundSets, ruleValue } from "./rules/store";
import { standing } from "./standing";

type Sql = Pick<SqlStorage, "exec">;

/** Eligibility (design 18.7): what the rulebook punishes or informs about, per player and per game. */
export type IssueKind =
  | "suspended"
  | "suspended-elsewhere"
  | "likely"
  | "not-on-roster"
  | "roster-unknown"
  | "approved"
  | "below-start"
  | "duplicate-number";

export type Issue = {
  kind: IssueKind;
  /** Hard issues are what the rulebook punishes with a forfeit or a sanction; soft ones inform. */
  hard: boolean;
  /** Null for an issue of the game. */
  personId: string | null;
  /** `suspended`: this game is number `game` of `of` owed; `of` is null while the suspension is open-ended. */
  game?: number;
  of?: number | null;
  /** `approved`: who noted it, what they wrote and what it covers. */
  notedBy?: string;
  note?: string;
  scope?: "game" | "season";
  /** `below-start`: how many are eligible and In, and the minimum. */
  count?: number;
  minimum?: number;
  /** `duplicate-number`: the shared number and the players who wear it. */
  number?: string;
  personIds?: string[];
};

type GameRow = {
  id: string;
  team_id: string;
  season_ref: string | null;
  opponent: string;
};

function gameRow(sql: Sql, gameId: string): GameRow {
  const game = sql
    .exec<GameRow>(
      "SELECT id, team_id, season_ref, opponent FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
}

/** The team's latest confirmed league link. */
function linkOf(sql: Sql, teamId: string) {
  return (
    sql
      .exec<{
        provider: string;
        league_ref: string;
        season_ref: string;
        league_team_ref: string;
      }>(
        "SELECT provider, league_ref, season_ref, league_team_ref FROM team_league_links WHERE team_id = ? AND conflict IS NULL ORDER BY confirmed_at DESC LIMIT 1",
        teamId,
      )
      .toArray()[0] ?? null
  );
}

/** Whether the league has told us who is on the team this season. */
function rosterKnown(sql: Sql, link: NonNullable<ReturnType<typeof linkOf>>) {
  return (
    sql
      .exec(
        "SELECT 1 FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND removed_at IS NULL LIMIT 1",
        link.provider,
        link.league_ref,
        link.season_ref,
        link.league_team_ref,
      )
      .toArray().length > 0
  );
}

/** The approval that covers this game, the game's own before the rest of the season's. */
function approvalOf(sql: Sql, game: GameRow, personId: string) {
  return (
    sql
      .exec<{ game_id: string; note: string; noted_by: string }>(
        `SELECT game_id, note, noted_by FROM league_approvals
         WHERE team_id = ? AND person_id = ? AND season_ref = ? AND game_id IN (?, '*')
         ORDER BY game_id = '*'`,
        game.team_id,
        personId,
        game.season_ref ?? "",
        game.id,
      )
      .toArray()[0] ?? null
  );
}

/** Every issue one player has for one game. */
export function eligibility(
  sql: Sql,
  gameId: string,
  personId: string,
): Issue[] {
  const game = gameRow(sql, gameId);
  const issues: Issue[] = [];
  const owing = standing(sql, personId);
  const at = owing.covered.indexOf(gameId);
  if (at >= 0)
    issues.push({
      kind: "suspended",
      hard: true,
      personId,
      game: owing.served + at + 1,
      of: owing.openEnded ? null : owing.owed,
    });
  const link = linkOf(sql, game.team_id);
  const elsewhere =
    sql
      .exec(
        "SELECT 1 FROM suspensions WHERE person_id = ? AND state = 'active' AND (team_id IS NULL OR team_id <> ?) LIMIT 1",
        personId,
        game.team_id,
      )
      .toArray().length > 0;
  if (
    elsewhere &&
    ruleValue(
      sql,
      boundSets(
        sql,
        link ? `${link.provider}:${link.league_ref}:${link.season_ref}` : null,
      ),
      "served_across_teams",
    ) === null
  )
    issues.push({ kind: "suspended-elsewhere", hard: false, personId });
  if (
    sql
      .exec(
        "SELECT 1 FROM discipline_events WHERE person_id = ? AND team_id = ? AND warning = 'open' AND game_id <> ? LIMIT 1",
        personId,
        game.team_id,
        game.id,
      )
      .toArray().length
  )
    issues.push({ kind: "likely", hard: false, personId });
  if (link) {
    if (!rosterKnown(sql, link))
      issues.push({ kind: "roster-unknown", hard: false, personId });
    else if (!leagueRoster(sql)(personId, game.team_id)) {
      const approval = approvalOf(sql, game, personId);
      issues.push(
        approval
          ? {
              kind: "approved",
              hard: false,
              personId,
              notedBy: approval.noted_by,
              note: approval.note,
              scope: approval.game_id === "*" ? "season" : "game",
            }
          : { kind: "not-on-roster", hard: true, personId },
      );
    }
  }
  return issues;
}

/**
 * Which of these players are suspended for the game. A pure filter over the candidates, so it composes with any list
 * of people (the answers, the waitlist's seated): `ids.filter((id) => !suspendedAmong(...).has(id))`.
 */
export function suspendedAmong(
  sql: Sql,
  gameId: string,
  ids: Iterable<string>,
): Set<string> {
  const out = new Set<string>();
  for (const id of new Set(ids))
    if (standing(sql, id).covered.includes(gameId)) out.add(id);
  return out;
}

/** Who stands on the dressed lineup (lines, pairs, goal and spares): scratches and the not placed play no part. */
function dressed(sql: Sql, gameId: string) {
  return sql
    .exec<{ slot: string; person_id: string }>(
      "SELECT slot, person_id FROM roster_slots WHERE game_id = ? AND person_id IS NOT NULL AND slot NOT LIKE 'SC%' AND slot NOT LIKE 'UN%'",
      gameId,
    )
    .toArray();
}

/** The issues of the game itself: too few eligible players In, and two skaters on one number. */
export function gameIssues(sql: Sql, gameId: string): Issue[] {
  const game = gameRow(sql, gameId);
  const issues: Issue[] = [];
  const link = linkOf(sql, game.team_id);
  const minimum = ruleValue<{ players: number }>(
    sql,
    boundSets(
      sql,
      link ? `${link.provider}:${link.league_ref}:${link.season_ref}` : null,
    ),
    "start_minimum",
  )?.players;
  if (minimum) {
    const count = registeredAnswers(sql, gameId).filter(
      (row) =>
        !eligibility(sql, gameId, row.person_id).some((issue) => issue.hard),
    ).length;
    if (count < minimum)
      issues.push({
        kind: "below-start",
        hard: true,
        personId: null,
        count,
        minimum,
      });
  }
  const byNumber = new Map<string, string[]>();
  for (const { slot, person_id } of dressed(sql, gameId)) {
    if (slot.startsWith("G")) continue;
    const row = sql
      .exec<{ number: string }>(
        "SELECT number FROM people WHERE id = ?",
        person_id,
      )
      .toArray()[0];
    if (!row?.number) continue;
    byNumber.set(row.number, [...(byNumber.get(row.number) ?? []), person_id]);
  }
  for (const [number, personIds] of byNumber)
    if (personIds.length > 1)
      issues.push({
        kind: "duplicate-number",
        hard: false,
        personId: null,
        number,
        personIds,
      });
  return issues;
}

/** The issues a publish of the staged lineup goes over: its dressed players' and the game's. */
export function publishIssues(sql: Sql, gameId: string): Issue[] {
  const ids = [...new Set(dressed(sql, gameId).map((row) => row.person_id))];
  return [
    ...ids.flatMap((id) => eligibility(sql, gameId, id)),
    ...gameIssues(sql, gameId),
  ];
}

function fnv(text: string) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Eight hex characters naming the hard issues: it changes when one appears or goes, never for a change of detail. */
export function issuesHash(issues: Issue[]): string {
  return fnv(
    issues
      .filter((issue) => issue.hard)
      .map((issue) => `${issue.kind}:${issue.personId ?? ""}`)
      .sort()
      .join("|"),
  );
}

/** The game's name for a refusal: "vs Wolves", or nothing when the opponent is unknown. */
const against = (game: GameRow) =>
  game.opponent ? ` · vs ${game.opponent}` : "";

/** A player's own In for a game they are suspended for (18.7 rule 1). Out and Maybe work. */
export class SuspendedError extends InputError {
  issue: Issue;
  constructor(issue: Issue, game: GameRow) {
    super(`Suspended${against(game)}`, "status", `Suspended${against(game)}`);
    this.name = "SuspendedError";
    this.issue = issue;
  }
}

/** A Captain or Alternate answering In for a suspended player is asked first (18.7 rule 2). */
export class AnswerAnywayError extends InputError {
  issue: Issue;
  constructor(issue: Issue) {
    super("Answer In anyway?", "status");
    this.name = "AnswerAnywayError";
    this.issue = issue;
  }
}

/** Refuses an In answer for a suspended player: the player's own always, an answer-for unless it says `anyway`. */
export function checkAnswerIn(
  sql: Sql,
  gameId: string,
  personId: string,
  forOther: boolean,
  anyway: boolean,
) {
  const issue = eligibility(sql, gameId, personId).find(
    (item) => item.kind === "suspended",
  );
  if (!issue) return;
  if (!forOther) throw new SuspendedError(issue, gameRow(sql, gameId));
  if (!anyway) throw new AnswerAnywayError(issue);
}

/** What the caller said about the hard issues of a publish. */
export type PublishGate = {
  /** The hash of the hard issues the caller was shown. */
  acknowledged?: string | null;
  /** The team's own timer: it never publishes over a hard issue. */
  automatic?: boolean;
};

/** A publish over hard issues the caller has not acknowledged, with the issues as they stand now. */
export class PublishIssuesError extends InputError {
  issues: Issue[];
  hash: string;
  constructor(issues: Issue[], hash: string, stale: boolean) {
    super(stale ? "Issues changed." : "Publish anyway?");
    this.name = "PublishIssuesError";
    this.issues = issues;
    this.hash = hash;
  }
}

/** The hard issues a publish goes over; refused unless the caller acknowledged exactly these. Writes nothing. */
export function checkPublish(
  sql: Sql,
  gameId: string,
  gate: PublishGate,
): Issue[] {
  const hard = publishIssues(sql, gameId).filter((issue) => issue.hard);
  if (!hard.length) return [];
  const hash = issuesHash(hard);
  if (gate.automatic || gate.acknowledged !== hash)
    throw new PublishIssuesError(
      hard,
      hash,
      !gate.automatic && typeof gate.acknowledged === "string",
    );
  return hard;
}

/** Records the hard issues a publish went over: on the roster, in the audit and in the log. */
export function recordPublish(
  sql: Sql,
  gameId: string,
  by: string,
  hard: Issue[],
  now: number,
) {
  if (!hard.length) return;
  const json = JSON.stringify(hard);
  sql.exec(
    "UPDATE rosters SET published_issues = ? WHERE game_id = ?",
    json,
    gameId,
  );
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, NULL, ?, NULL, ?, ?, ?)",
    gameRow(sql, gameId).team_id,
    `publish-issues:${gameId}`,
    json,
    by,
    now,
  );
  console.error(
    JSON.stringify({ event: "eligibility_publish", hard: hard.length }),
  );
}

// Approvals (design 18.7).

const ACTIONS = ["approval-set", "approval-clear"] as const;
export const isApprovalAction = (action: string) =>
  (ACTIONS as readonly string[]).includes(action);

const NOTE_LENGTH = 60;

export type ApprovalContext = { sql: Sql; who: Who; now: number };

/**
 * `approval-set` and `approval-clear`, by a Captain or Alternate of the game's team or a manager: this game, or the
 * rest of the season (`scope: "season"`). Setting what is already there and clearing what is not change nothing, so
 * a repeated request is a no-op.
 */
export function applyApprovalAction(
  ctx: ApprovalContext,
  action: (typeof ACTIONS)[number],
  payload: Record<string, unknown>,
): { changed: boolean } {
  const { sql, who, now } = ctx;
  const game = gameRow(sql, String(payload.gameId ?? ""));
  const rank = who.rank(game.team_id);
  if (!who.access.manager && rank !== "captain" && rank !== "alternate")
    throw new InputError(
      "Only a Captain, an Alternate or a manager can change this.",
    );
  const personId = String(payload.personId ?? "");
  if (!sql.exec("SELECT 1 FROM people WHERE id = ?", personId).toArray().length)
    throw new InputError("Player not found.");
  const scope = payload.scope === "season" ? "season" : "game";
  const key = {
    team: game.team_id,
    season: game.season_ref ?? "",
    game: scope === "season" ? "*" : game.id,
  };
  const before = sql
    .exec<{ note: string; noted_by: string }>(
      "SELECT note, noted_by FROM league_approvals WHERE team_id = ? AND person_id = ? AND season_ref = ? AND game_id = ?",
      key.team,
      personId,
      key.season,
      key.game,
    )
    .toArray()[0];
  const audit = (subject: string, was: unknown, after: unknown) =>
    sql.exec(
      "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      key.team,
      personId,
      subject,
      was === null ? null : JSON.stringify(was),
      after === null ? null : JSON.stringify(after),
      who.actorId,
      now,
    );
  if (action === "approval-clear") {
    if (!before) return { changed: false };
    sql.exec(
      "DELETE FROM league_approvals WHERE team_id = ? AND person_id = ? AND season_ref = ? AND game_id = ?",
      key.team,
      personId,
      key.season,
      key.game,
    );
    audit("approval-clear", before, null);
    return { changed: true };
  }
  const note = String(payload.note ?? "").trim();
  if (note.length > NOTE_LENGTH)
    throw new InputError(`Keep the note to ${NOTE_LENGTH} characters.`, "note");
  if (before && before.note === note) return { changed: false };
  sql.exec(
    `INSERT INTO league_approvals (team_id, person_id, season_ref, game_id, note, noted_by, noted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (team_id, person_id, season_ref, game_id) DO UPDATE SET
       note = excluded.note, noted_by = excluded.noted_by, noted_at = excluded.noted_at`,
    key.team,
    personId,
    key.season,
    key.game,
    note,
    who.actorId,
    now,
  );
  audit("approval-set", before ?? null, { note, scope });
  return { changed: true };
}
