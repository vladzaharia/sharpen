import { checkTeamText } from "../core/team-text";
import { InputError } from "../errors";
import { escapeMarkdown } from "../markdown";
import { namesOf, numbersOf } from "../people/facts";
import { registeredAnswers } from "./availability";
import type { Who } from "./games";
import { onGameMerged } from "./league/game-merged";
import { resolvedValue, rulesAt, seasonKey } from "./rules/resolve";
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
  starts_at: number;
  local_date: string;
  provider: string | null;
  league_ref: string | null;
};

function gameRow(sql: Sql, gameId: string): GameRow {
  const game = sql
    .exec<GameRow>(
      "SELECT id, team_id, season_ref, provider, league_ref, opponent, starts_at, local_date FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
}

/**
 * The team's confirmed league link for the game's season: a game of a season the team has no link for has no league
 * source. A game without a season takes the latest link.
 */
function linkOf(sql: Sql, game: GameRow) {
  return (
    sql
      .exec<{
        provider: string;
        league_ref: string;
        season_ref: string;
        league_team_ref: string;
      }>(
        `SELECT provider, league_ref, season_ref, league_team_ref FROM ${game.season_ref ? "team_league_links" : "available_league_links"}
         WHERE team_id = ? AND conflict IS NULL AND (? IS NULL OR season_ref = ?) AND (? IS NULL OR provider=?) AND (? IS NULL OR league_ref=?)
         ORDER BY confirmed_at DESC LIMIT 1`,
        game.team_id,
        game.season_ref,
        game.season_ref,
        game.provider,
        game.provider,
        game.league_ref,
        game.league_ref,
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

/** Whether the player's confirmed league link says they are on the team's league roster, or null when no link ties them to the league. */
function onLeagueRoster(
  sql: Sql,
  link: NonNullable<ReturnType<typeof linkOf>>,
  personId: string,
) {
  const rows = sql
    .exec<{ listed: number }>(
      `SELECT EXISTS (
         SELECT 1 FROM league_roster r
         WHERE r.provider = pl.provider AND r.league_ref = pl.league_ref AND r.season_ref = ?
           AND r.league_team_ref = ? AND r.player_ref = pl.player_ref AND r.removed_at IS NULL
       ) listed
       FROM player_league_links pl
       WHERE pl.person_id = ? AND pl.provider = ? AND pl.league_ref = ? AND pl.conflict IS NULL`,
      link.season_ref,
      link.league_team_ref,
      personId,
      link.provider,
      link.league_ref,
    )
    .toArray();
  return rows.length ? rows.some((row) => row.listed === 1) : null;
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

/**
 * The approvals that cover a game, one per player, with who noted each (a name) and when: what the player sheet says.
 * A player's own game approval comes before the season's, as `approvalOf` decides for the issue.
 */
export function gameApprovals(sql: Sql, gameId: string) {
  const game = gameRow(sql, gameId);
  const rows = sql
    .exec<{
      person_id: string;
      game_id: string;
      note: string;
      noted_at: number;
      by_id: string;
    }>(
      `SELECT a.person_id, a.game_id, a.note, a.noted_at,
         COALESCE((SELECT person_id FROM profiles WHERE discord_id = a.noted_by), a.noted_by) AS by_id
       FROM league_approvals a
       WHERE a.team_id = ? AND a.season_ref = ? AND a.game_id IN (?, '*')
       ORDER BY a.person_id, a.game_id = '*'`,
      game.team_id,
      game.season_ref ?? "",
      game.id,
    )
    .toArray();
  const names = namesOf(
    sql,
    rows.map((row) => row.by_id),
  );
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.person_id)) return [];
    seen.add(row.person_id);
    return [
      {
        personId: row.person_id,
        scope: row.game_id === "*" ? ("season" as const) : ("game" as const),
        note: row.note,
        by: names.get(row.by_id) ?? null,
        at: row.noted_at,
      },
    ];
  });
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
  const item = owing.items.find((row) => row.covered.includes(gameId));
  if (item)
    issues.push({
      kind: "suspended",
      hard: true,
      personId,
      game: item.served + item.covered.indexOf(gameId) + 1,
      of: item.openEnded ? null : item.owed,
    });
  const link = linkOf(sql, game);
  const elsewhere = owing.items.some(
    (row) =>
      (row.openEnded || (row.left ?? 0) > 0) &&
      (row.teamId === null || row.teamId !== game.team_id),
  );
  if (
    elsewhere &&
    resolvedValue(
      rulesAt(sql, {
        teamId: game.team_id,
        date: game.local_date,
        season: seasonKey(game) ?? (link && seasonKey(link)),
      }),
      "served_across_teams",
    ) === null
  )
    issues.push({ kind: "suspended-elsewhere", hard: false, personId });
  if (
    sql
      .exec(
        `SELECT 1 FROM discipline_events d JOIN games e ON e.id = d.game_id
         WHERE d.person_id = ? AND d.team_id = ? AND d.warning = 'open' AND d.game_id <> ? AND e.starts_at < ? LIMIT 1`,
        personId,
        game.team_id,
        game.id,
        game.starts_at,
      )
      .toArray().length
  )
    issues.push({ kind: "likely", hard: false, personId });
  if (link) {
    if (!rosterKnown(sql, link))
      issues.push({ kind: "roster-unknown", hard: false, personId });
    else if (onLeagueRoster(sql, link, personId) === false) {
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
          : { kind: "not-on-roster", hard: false, personId },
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
  const wanted = new Set(ids);
  if (!wanted.size) return out;
  // One query names who owes games to this game's team; only they need their standing read.
  const owing = sql
    .exec<{ person_id: string }>(
      `SELECT DISTINCT person_id FROM suspensions
       WHERE state = 'active' AND team_id = (SELECT team_id FROM games WHERE id = ?)`,
      gameId,
    )
    .toArray();
  for (const { person_id } of owing)
    if (
      wanted.has(person_id) &&
      standing(sql, person_id).covered.includes(gameId)
    )
      out.add(person_id);
  return out;
}

/** Who stands on the dressed lineup (lines, pairs, goal and spares): scratches and the not placed play no part. */
function dressed(sql: Sql, gameId: string) {
  return sql
    .exec<{ slot: string; person_id: string }>(
      "SELECT slot, person_id FROM active_roster_slots WHERE game_id = ? AND person_id IS NOT NULL AND slot NOT LIKE 'SC%' AND slot NOT LIKE 'UN%'",
      gameId,
    )
    .toArray();
}

function startClaim(sql: Sql, gameId: string) {
  const game = gameRow(sql, gameId);
  const link = linkOf(sql, game);
  return rulesAt(sql, {
    teamId: game.team_id,
    date: game.local_date,
    season: seasonKey(game) ?? (link && seasonKey(link)),
  }).claim("start_minimum");
}

export function startMinimum(sql: Sql, gameId: string): number | null {
  const claim = startClaim(sql, gameId);
  return (claim?.value as { players: number } | undefined)?.players ?? null;
}

export function startSource(sql: Sql, gameId: string): string | null {
  return startClaim(sql, gameId)?.source ?? null;
}

/** The issues of the game itself: too few eligible players In, and two skaters on one number. */
export function gameIssues(sql: Sql, gameId: string): Issue[] {
  const issues: Issue[] = [];
  const minimum = startMinimum(sql, gameId);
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
  const skaters = dressed(sql, gameId).filter(
    ({ slot }) => !slot.startsWith("G"),
  );
  const team = sql
    .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", gameId)
    .toArray()[0];
  const numbers = numbersOf(
    sql,
    skaters.map((spot) => spot.person_id),
    team?.team_id,
  );
  // "07" and "7" are one number.
  const byNumber = new Map<string, [string, string[]]>();
  for (const { person_id } of skaters) {
    const number = numbers.get(person_id);
    if (!number) continue;
    const key = String(Number(number));
    const [shown, ids] = byNumber.get(key) ?? [number, []];
    byNumber.set(key, [shown, [...ids, person_id]]);
  }
  for (const [number, personIds] of byNumber.values())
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
  game.opponent ? ` · vs ${escapeMarkdown(game.opponent)}` : "";

/** A player's own In for a game they are suspended for (18.7 rule 1). Out and Maybe work. */
export class SuspendedError extends InputError {
  issue: Issue;
  constructor(issue: Issue, game: GameRow) {
    super(`Suspended${against(game)}`, "status", `Suspended${against(game)}`);
    this.name = "SuspendedError";
    this.issue = issue;
  }
}

/** A refusal that a Captain or Alternate can pass with `anyway` and the hash of the issues it names, as they stand now. */
export class IssuesError extends InputError {
  issues: Issue[];
  hash: string;
  /** The caller had acknowledged issues, and they are not the ones that stand now. */
  stale: boolean;
  constructor(
    message: string,
    issues: Issue[],
    hash: string,
    stale: boolean,
    field?: string,
  ) {
    super(message, field);
    this.name = "IssuesError";
    this.issues = issues;
    this.hash = hash;
    this.stale = stale;
  }
}

/** A Captain or Alternate answering In for a suspended player is asked first (18.7 rule 2). */
export class AnswerAnywayError extends IssuesError {
  constructor(issue: Issue, hash: string, stale: boolean) {
    super(
      stale ? "Issues changed" : "Answer In anyway?",
      [issue],
      hash,
      stale,
      "status",
    );
    this.name = "AnswerAnywayError";
  }
}

/**
 * Refuses an In answer for a suspended player: the player's own always, an answer-for unless `acknowledged` is the
 * hash of the issue as it stands now (a changed one is asked again).
 */
export function checkAnswerIn(
  sql: Sql,
  gameId: string,
  personId: string,
  forOther: boolean,
  acknowledged: string | null,
) {
  const issue = eligibility(sql, gameId, personId).find(
    (item) => item.kind === "suspended",
  );
  if (!issue) return;
  if (!forOther) throw new SuspendedError(issue, gameRow(sql, gameId));
  const hash = issuesHash([issue]);
  if (acknowledged !== hash)
    throw new AnswerAnywayError(issue, hash, typeof acknowledged === "string");
}

/** What the caller said about the hard issues of a publish. */
export type PublishGate = {
  /** The hash of the hard issues the caller was shown. */
  acknowledged?: string | null;
  /** The team's own timer: it never publishes over a hard issue. */
  automatic?: boolean;
};

/** A publish over hard issues the caller has not acknowledged, with the issues as they stand now. */
export class PublishIssuesError extends IssuesError {
  constructor(issues: Issue[], hash: string, stale: boolean) {
    super(stale ? "Issues changed" : "Publish anyway?", issues, hash, stale);
    this.name = "PublishIssuesError";
  }
}

/**
 * The hard issues a publish goes over, or one player's when `personId` is given (a fill); refused unless the caller
 * acknowledged exactly these. Writes nothing.
 */
export function checkPublish(
  sql: Sql,
  gameId: string,
  gate: PublishGate,
  personId?: string,
): Issue[] {
  const hard = (
    personId ? eligibility(sql, gameId, personId) : publishIssues(sql, gameId)
  ).filter((issue) => issue.hard);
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

/**
 * Records the hard issues a publish went over: on the roster (`NULL` for a clean publish), and in the audit and the
 * log when there are any. A fill adds its player's to what the lineup already went over.
 */
export function recordPublish(
  sql: Sql,
  gameId: string,
  by: string,
  hard: Issue[],
  now: number,
  fill = false,
) {
  if (fill && !hard.length) return;
  const kept = fill
    ? (sql
        .exec<{ published_issues: string | null }>(
          "SELECT published_issues FROM rosters WHERE game_id = ?",
          gameId,
        )
        .toArray()[0]?.published_issues ?? null)
    : null;
  const json = hard.length
    ? JSON.stringify([...(kept ? JSON.parse(kept) : []), ...hard])
    : null;
  sql.exec(
    "UPDATE rosters SET published_issues = ? WHERE game_id = ?",
    json,
    gameId,
  );
  if (!hard.length) return;
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, NULL, ?, NULL, ?, ?, ?)",
    gameRow(sql, gameId).team_id,
    `publish-issues:${gameId}`,
    JSON.stringify(hard),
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
  // A game outside a season has no season to approve for: its approval is the game's own.
  if (scope === "season" && !game.season_ref)
    throw new InputError("This game has no season.", "scope");
  const key = {
    team: game.team_id,
    season: game.season_ref ?? "",
    game: scope === "season" ? "*" : game.id,
  };
  const subjectOf = (action: string) =>
    `${action}:${key.team}:${personId}:${key.game}`;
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
    audit(subjectOf("approval-clear"), before, null);
    return { changed: true };
  }
  const note = String(payload.note ?? "").trim();
  if (note.length > NOTE_LENGTH)
    throw new InputError(`Keep the note to ${NOTE_LENGTH} characters.`, "note");
  if (before && before.note === note) return { changed: false };
  checkTeamText(note, "note");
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
  audit(subjectOf("approval-set"), before ?? null, { note, scope });
  return { changed: true };
}

// An approval noted for the absorbed game covers the game that survives; where both have one for a person, the survivor's stays.
onGameMerged(
  "league_approvals",
  (sql, from, to) => {
    sql.exec(
      "UPDATE OR IGNORE league_approvals SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM league_approvals WHERE game_id = ?", from);
  },
  { tables: ["league_approvals"] },
);
