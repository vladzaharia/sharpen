import { NO_FIRST_CHOICE, POSITION_NAMES, RANK_TWICE } from "../copy";
import { InputError } from "../errors";
import { rosterRanked } from "./roster";

export const POSITIONS = ["C", "W", "D", "G"] as const;
export type Position = (typeof POSITIONS)[number];
/** Rank 1 to 4 per position; null is "No": the player will not play it. */
export type Ranking = Record<Position, number | null>;
export type SavedRanking = {
  ranking: Ranking;
  source: "import" | "self" | "ca";
  updatedAt: number;
};
type Sql = Pick<SqlStorage, "exec">;

/** Whose ranking wins, best first: the player's own, then a Captain's, then an import. */
export const RANK_SOURCES: readonly SavedRanking["source"][] = [
  "self",
  "ca",
  "import",
];
/** A source's place in the precedence, lower is better; an unknown source ranks last. */
export function sourcePrecedence(source: string) {
  const at = RANK_SOURCES.indexOf(source as SavedRanking["source"]);
  return at < 0 ? RANK_SOURCES.length : at;
}
/** An import may only fill a missing ranking or replace an earlier import. */
export const importMayReplace = (saved: { source: string } | null) =>
  !saved || sourcePrecedence(saved.source) >= sourcePrecedence("import");

/** One ranking rule for every surface (design 9.1): each position 1 to 4 or No, ranks distinct, a 1st choice. */
export function validateRanking(raw: unknown): Ranking {
  const input = (raw ?? {}) as Record<string, unknown>;
  const ranking = {} as Ranking;
  for (const position of POSITIONS) {
    const value = input[position];
    if (value === null || value === "no") ranking[position] = null;
    else if (
      typeof value === "number" ||
      (typeof value === "string" && /^[1-4]$/.test(value))
    ) {
      const rank = Number(value);
      if (!Number.isInteger(rank) || rank < 1 || rank > 4)
        throw new InputError(RANK_TWICE);
      ranking[position] = rank;
    } else
      throw new InputError(`Choose a rank for ${POSITION_NAMES[position]}`);
  }
  const ranks = POSITIONS.map((p) => ranking[p]).filter((r) => r !== null);
  if (new Set(ranks).size !== ranks.length) throw new InputError(RANK_TWICE);
  if (!ranks.includes(1)) throw new InputError(NO_FIRST_CHOICE);
  return ranking;
}

export function personOf(sql: Sql, discordId: string): string | undefined {
  return sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
}

/** The person's ranking, or null when none was ever saved. */
export function readRanking(sql: Sql, personId: string): SavedRanking | null {
  const rows = sql
    .exec<{
      position: Position;
      rank: number | null;
      source: SavedRanking["source"];
      updated_at: number;
    }>(
      "SELECT position, rank, source, updated_at FROM position_ranks WHERE person_id = ?",
      personId,
    )
    .toArray();
  const [first] = rows;
  if (!first) return null;
  const ranking = Object.fromEntries(
    POSITIONS.map((p) => [p, null]),
  ) as Ranking;
  for (const row of rows) ranking[row.position] = row.rank;
  return {
    ranking,
    source: first.source,
    updatedAt: Math.max(...rows.map((r) => r.updated_at)),
  };
}

/**
 * Writes the whole ranking at once: the four rows are deleted and inserted, so swapping 1st and 2nd never
 * meets the unique index half-way. Runs in the caller's transaction. An import never replaces a ranking
 * a person or a Captain entered; it returns false then. A bulk caller passes `refresh` false and calls
 * `rosterRankedMany` once afterwards.
 */
export const POSITIONS_UNAVAILABLE = "Positions are unavailable.";

/**
 * The one gate for saving a ranking, on the web and in Discord: Teams is on
 * (`off` is its refusal, or null), the profile has a person, and the caller is
 * that person or a manager. Returns the person.
 */
export function positionsPerson(
  sql: Sql,
  gate: {
    off: string | null;
    actorId: string;
    manager: boolean;
    profileId?: string;
  },
): string {
  if (gate.off) throw new InputError(gate.off);
  const profileId = gate.profileId ?? gate.actorId;
  if (profileId !== gate.actorId && !gate.manager)
    throw new InputError(POSITIONS_UNAVAILABLE);
  const person = personOf(sql, profileId);
  if (!person) throw new InputError(POSITIONS_UNAVAILABLE);
  return person;
}

export function saveRanking(
  sql: Sql,
  personId: string,
  raw: unknown,
  source: SavedRanking["source"],
  actorId: string,
  now = Date.now(),
  refresh = true,
): boolean {
  const ranking = validateRanking(raw);
  const saved = source === "import" ? readRanking(sql, personId) : null;
  if (!importMayReplace(saved)) return false;
  sql.exec("DELETE FROM position_ranks WHERE person_id = ?", personId);
  for (const position of POSITIONS)
    sql.exec(
      "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      personId,
      position,
      ranking[position],
      source,
      actorId,
      now,
    );
  if (refresh) rosterRanked(sql, personId, now);
  return true;
}

/** The ranked positions, first choice first, for words on a card: "Center 1st · Wing 2nd". */
export function rankedPositions(ranking: Ranking) {
  return POSITIONS.flatMap((position) => {
    const rank = ranking[position];
    return rank === null ? [] : [{ position, rank }];
  }).sort((a, b) => a.rank - b.rank);
}
