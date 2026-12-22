import {
  CHOOSE_KIND,
  NO_FIRST_CHOICE,
  POSITION_NAMES,
  POSITIONS_UNAVAILABLE,
  RANK_TWICE,
} from "../copy";
import { InputError } from "../errors";
import { rosterRanked } from "./roster";

/** Every position, for words and groups: a Goalie plays G, a Skater one of the three skating positions. */
export const POSITIONS = ["C", "W", "D", "G"] as const;
export type Position = (typeof POSITIONS)[number];
/** The positions a Skater ranks. */
export const SKATER_POSITIONS = ["C", "W", "D"] as const;
export type SkaterPosition = (typeof SKATER_POSITIONS)[number];
export const PLAYER_KINDS = ["skater", "goalie"] as const;
export type PlayerKind = (typeof PLAYER_KINDS)[number];
/** A Skater's rank 1 to 3 per skating position; null is "No": the player will not play it. */
export type Ranking = Record<SkaterPosition, number | null>;
/** What a player answers: Skater with a ranking, or Goalie with none. */
export type Positions =
  | { kind: "skater"; ranking: Ranking }
  | { kind: "goalie"; ranking: null };
type Source = "import" | "self" | "ca";
export type SavedRanking = {
  ranking: Ranking;
  source: Source;
  updatedAt: number;
};
type Sql = Pick<SqlStorage, "exec">;

/** Whose ranking wins, best first: the player's own, then a Captain's, then an import. */
export const RANK_SOURCES: readonly Source[] = ["self", "ca", "import"];
/** A source's place in the precedence, lower is better; an unknown source ranks last. */
export function sourcePrecedence(source: string) {
  const at = RANK_SOURCES.indexOf(source as Source);
  return at < 0 ? RANK_SOURCES.length : at;
}
/** An import may only fill a missing answer or replace an earlier import. */
export const importMayReplace = (saved: { source: string } | null) =>
  !saved || sourcePrecedence(saved.source) >= sourcePrecedence("import");

/** A Skater's ranking (design 9.1): each skating position 1 to 3 or No, ranks distinct, a 1st choice. */
export function validateRanking(raw: unknown): Ranking {
  const input = (raw ?? {}) as Record<string, unknown>;
  const ranking = {} as Ranking;
  for (const position of SKATER_POSITIONS) {
    const value = input[position];
    if (value === null || value === "no") ranking[position] = null;
    else if (
      typeof value === "number" ||
      (typeof value === "string" && /^[1-3]$/.test(value))
    ) {
      const rank = Number(value);
      if (!Number.isInteger(rank) || rank < 1 || rank > 3)
        throw new InputError(RANK_TWICE);
      ranking[position] = rank;
    } else
      throw new InputError(`Choose a rank for ${POSITION_NAMES[position]}`);
  }
  const ranks = SKATER_POSITIONS.map((p) => ranking[p]).filter(
    (r) => r !== null,
  );
  if (new Set(ranks).size !== ranks.length) throw new InputError(RANK_TWICE);
  if (!ranks.includes(1)) throw new InputError(NO_FIRST_CHOICE);
  return ranking;
}

/** The one rule for every surface: Skater or Goalie is required; only a Skater ranks, a Goalie's ranking is cleared. */
export function validatePositions(raw: unknown): Positions {
  const input = (raw ?? {}) as Record<string, unknown>;
  if (input.kind === "goalie") return { kind: "goalie", ranking: null };
  if (input.kind !== "skater") throw new InputError(CHOOSE_KIND);
  return { kind: "skater", ranking: validateRanking(input) };
}

export function personOf(sql: Sql, discordId: string): string | undefined {
  return sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
}

/**
 * Skater or Goalie for this person on this team: the team's own answer, else the person's, else null (unanswered).
 * A null team reads the person's answer only.
 */
export function playerKind(
  sql: Sql,
  personId: string,
  teamId: string | null,
): PlayerKind | null {
  return (
    sql
      .exec<{ kind: PlayerKind }>(
        "SELECT kind FROM player_kinds WHERE person_id = ? AND team_id IN (?, '') ORDER BY team_id = '' LIMIT 1",
        personId,
        teamId ?? "",
      )
      .toArray()[0]?.kind ?? null
  );
}

/** The batch form of playerKind: each team choice takes precedence over the person's own choice. */
export function teamPlayerKinds(
  sql: Sql,
  teamId: string,
): Map<string, PlayerKind> {
  const kinds = new Map<string, PlayerKind>();
  for (const row of sql
    .exec<{ person_id: string; kind: PlayerKind }>(
      "SELECT person_id, kind FROM player_kinds WHERE team_id IN (?, '') ORDER BY team_id = ''",
      teamId,
    )
    .toArray())
    if (!kinds.has(row.person_id)) kinds.set(row.person_id, row.kind);
  return kinds;
}

/** The saved skater preferences for each person, first choice first. */
export function skaterRanksByPerson(sql: Sql): Map<string, SkaterPosition[]> {
  const ranked = new Map<string, SkaterPosition[]>();
  for (const row of sql
    .exec<{ person_id: string; position: SkaterPosition }>(
      "SELECT person_id, position FROM position_ranks WHERE rank IS NOT NULL AND position <> 'G' ORDER BY rank",
    )
    .toArray()) {
    const positions = ranked.get(row.person_id) ?? [];
    positions.push(row.position);
    ranked.set(row.person_id, positions);
  }
  return ranked;
}

/** A Skater's ranked skating positions, first choice first; empty for a Goalie and for no ranking. */
export function skaterPositions(
  sql: Sql,
  personId: string,
  teamId: string | null,
): SkaterPosition[] {
  if (playerKind(sql, personId, teamId) === "goalie") return [];
  return sql
    .exec<{ position: SkaterPosition }>(
      "SELECT position FROM position_ranks WHERE person_id = ? AND rank IS NOT NULL AND position <> 'G' ORDER BY rank",
      personId,
    )
    .toArray()
    .map((row) => row.position);
}

/** The person's own answer with who gave it, for the precedence of an import; null when none was ever saved. */
export function readPositions(
  sql: Sql,
  personId: string,
): (Positions & { source: Source; updatedAt: number }) | null {
  const kind = sql
    .exec<{ kind: PlayerKind; source: Source; updated_at: number }>(
      "SELECT kind, source, updated_at FROM player_kinds WHERE person_id = ? AND team_id = ''",
      personId,
    )
    .toArray()[0];
  if (!kind) return null;
  if (kind.kind === "goalie")
    return {
      kind: "goalie",
      ranking: null,
      source: kind.source,
      updatedAt: kind.updated_at,
    };
  const ranking = Object.fromEntries(
    SKATER_POSITIONS.map((p) => [p, null]),
  ) as Ranking;
  for (const row of sql
    .exec<{ position: Position; rank: number | null }>(
      "SELECT position, rank FROM position_ranks WHERE person_id = ? AND position <> 'G'",
      personId,
    )
    .toArray())
    ranking[row.position as SkaterPosition] = row.rank;
  return {
    kind: "skater",
    ranking,
    source: kind.source,
    updatedAt: kind.updated_at,
  };
}

/**
 * The one gate for saving positions, on the web and in Discord: Teams is on
 * (`off` is its refusal, or null), the profile has a person, and it is the
 * caller's own; an answer saved here is the player's own choice. Returns the person.
 */
export function positionsPerson(
  sql: Sql,
  gate: { off: string | null; actorId: string; profileId?: string },
): string {
  if (gate.off) throw new InputError(gate.off);
  if ((gate.profileId ?? gate.actorId) !== gate.actorId)
    throw new InputError(POSITIONS_UNAVAILABLE);
  const person = personOf(sql, gate.actorId);
  if (!person) throw new InputError(POSITIONS_UNAVAILABLE);
  return person;
}

/** Sets Skater or Goalie for one team (a hand-added player), leaving the person's own answer alone. */
export function saveTeamKind(
  sql: Sql,
  personId: string,
  teamId: string,
  kind: PlayerKind,
  source: Source,
  actorId: string,
  now = Date.now(),
) {
  sql.exec(
    "INSERT OR REPLACE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    personId,
    teamId,
    kind,
    source,
    actorId,
    now,
  );
}

/**
 * Saves Skater or Goalie and a Skater's ranking at once, for every team: the person's answer replaces any one team's,
 * and a Skater's ranking rows are deleted and inserted (Goalie keeps them), so swapping 1st and 2nd never meets the unique index half-way. Runs in
 * the caller's transaction. An import never replaces an answer a person or a Captain gave; it returns false then. A bulk
 * caller passes `refresh` false and calls `rosterRankedMany` once afterwards.
 */
export function savePositions(
  sql: Sql,
  personId: string,
  raw: unknown,
  source: Source,
  actorId: string,
  now = Date.now(),
  refresh = true,
): boolean {
  const positions = validatePositions(raw);
  if (source === "import" && !importMayReplace(readPositions(sql, personId)))
    return false;
  sql.exec("DELETE FROM player_kinds WHERE person_id = ?", personId);
  saveTeamKind(sql, personId, "", positions.kind, source, actorId, now);
  if (positions.ranking) {
    sql.exec("DELETE FROM position_ranks WHERE person_id = ?", personId);
    for (const position of SKATER_POSITIONS)
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        personId,
        position,
        positions.ranking[position],
        source,
        actorId,
        now,
      );
  }
  if (refresh) rosterRanked(sql, personId, now);
  return true;
}

/** The ranked positions, first choice first, for words on a card: "Center 1st · Wing 2nd"; a Goalie is "Goalie". */
export function rankedPositions(
  kind: PlayerKind | null,
  skaters: readonly SkaterPosition[],
): { position: Position; rank: number }[] {
  if (kind === "goalie") return [{ position: "G", rank: 1 }];
  return skaters.map((position, at) => ({ position, rank: at + 1 }));
}

/** A player's ranks as the lineup builder reads them: a Goalie only in goal, a Skater never in goal, unanswered unranked. */
export function lineupRanks(
  sql: Sql,
  personId: string,
  teamId: string,
): Partial<Record<Position, 1 | 2 | 3 | 4 | null>> {
  const kind = playerKind(sql, personId, teamId);
  if (kind === "goalie") return { C: null, W: null, D: null, G: 1 };
  const skaters = skaterPositions(sql, personId, teamId);
  if (!skaters.length) return kind ? { G: null } : {};
  return Object.fromEntries([
    ...SKATER_POSITIONS.map((p) => {
      const at = skaters.indexOf(p);
      return [p, at < 0 ? null : ((at + 1) as 1 | 2 | 3)];
    }),
    ["G", null],
  ]);
}
