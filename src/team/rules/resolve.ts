import type { BookId } from "./books/books";
import { bookClaim } from "./books/claims";
import { leagueRulebook, rulebooksOn, teamChoiceAt } from "./books/team";
import { parseSeason, type RuleSet, SEED_SETS } from "./store";
import { checkValue, type RuleKey } from "./values";

type Sql = Pick<SqlStorage, "exec">;
type Context = {
  teamId: string | null;
  date: string;
  season?: string | null;
  provider?: string | null;
  leagueRef?: string | null;
};
type Resolved = {
  value: unknown;
  source: string | null;
  origin: string;
  edition?: string;
  revision?: number;
};
export type Effective = {
  active: boolean;
  book: BookId | null;
  claim(key: RuleKey): Resolved | null;
};
const empty: Effective = { active: false, book: null, claim: () => null };

/** A human season pin wins over stock for that league; an unpinned human publication stays with its own league. */
function legacySet(
  sql: Sql,
  season: string | null | undefined,
  choice?: BookId,
) {
  const link = season && parseSeason(season);
  const seed =
    choice &&
    SEED_SETS.find((set) => (set.provider ?? set.authority) === choice);
  const authority =
    link ||
    (seed &&
      seed.provider &&
      seed.leagueRef && {
        provider: seed.provider,
        leagueRef: seed.leagueRef,
        seasonRef: null,
      });
  if (!authority) return;
  return sql
    .exec<RuleSet & { pinned: number }>(
      `SELECT s.*,1 AS pinned FROM season_rule_sets b JOIN rule_sets s ON s.id=b.rule_set_id
      WHERE b.provider=?1 AND b.league_ref=?2 AND b.season_ref=?3
      UNION ALL SELECT s.*,0 AS pinned FROM rule_sets s
      WHERE s.authority='league' AND s.provider=?1 AND s.league_ref=?2 AND s.state='published'
        AND (s.created_by<>'system' OR s.published_by<>'system' OR EXISTS (SELECT 1 FROM rule_values v WHERE v.rule_set_id=s.id AND v.set_by<>'system'))
      LIMIT 1`,
      authority.provider,
      authority.leagueRef,
      authority.seasonRef,
    )
    .toArray()[0];
}

export function seasonKey(row: {
  provider?: unknown;
  league_ref?: unknown;
  season_ref?: unknown;
}) {
  return typeof row.provider === "string" &&
    typeof row.league_ref === "string" &&
    typeof row.season_ref === "string"
    ? `${row.provider}:${row.league_ref}:${row.season_ref}`
    : null;
}

/** The dated team choice owns decisions. Browsing a stock publication cannot turn a book on. */
export function rulesAt(sql: Sql, context: Context): Effective {
  const { teamId, date } = context;
  const choice = teamId ? teamChoiceAt(sql, teamId, date) : undefined;
  if (choice === "none") return empty;
  const legacy = legacySet(sql, context.season, choice);
  const legacyBook =
    legacy && leagueRulebook(legacy.provider, legacy.league_ref);
  // An originless league suspension can use its own authority only on a server that selected it.
  const league = !teamId
    ? leagueRulebook(context.provider ?? null, context.leagueRef ?? null)
    : null;
  const book: BookId | null =
    choice ??
    legacyBook ??
    (league && rulebooksOn(sql).includes(league) ? league : null);
  const local = legacy && (!choice || legacyBook === choice) ? legacy : null;
  // Copying/publishing or pinning a set chose the whole revision. Editing a single stock value chose only that key.
  const fullSet =
    !!local &&
    (local.pinned === 1 ||
      local.created_by !== "system" ||
      (local.published_by !== null && local.published_by !== "system"));
  const useBook =
    !!choice || (!teamId && !!league && rulebooksOn(sql).includes(league));
  if (!book && !local) return empty;
  type Override = {
    key: RuleKey;
    state: string;
    value: string | null;
    schema_version: number;
    from_date: string;
    set_at: number;
  };
  const overrides = book
    ? new Map(
        sql
          .exec<Override>(
            `SELECT r.key,r.state,r.value,r.schema_version,r.from_date,r.set_at FROM rule_overrides r WHERE r.rulebook=?1 AND r.from_date=(
      SELECT MAX(o.from_date) FROM rule_overrides o WHERE o.rulebook=?1 AND o.key=r.key AND o.from_date<=?2)`,
            book,
            date,
          )
          .toArray()
          .map((row) => [row.key, row]),
      )
    : new Map<RuleKey, Override>();
  const stored = local
    ? new Map(
        sql
          .exec<{
            key: string;
            value: string | null;
            citation: string | null;
            set_by: string;
            set_at: number;
          }>(
            `SELECT v.key,v.value,v.set_by,v.set_at,e.citation FROM rule_values v LEFT JOIN rule_entries e ON e.rule_set_id=v.rule_set_id AND e.key=v.entry_key
    WHERE v.rule_set_id=?`,
            local.id,
          )
          .toArray()
          .map((row) => [row.key, row]),
      )
    : null;
  return {
    active: true,
    book,
    claim(key) {
      const published = book ? bookClaim(book, key) : null;
      const entry = stored?.get(key);
      // Legacy admin writes still work after migration. Their timestamps are milliseconds; migrated overrides use seconds.
      const dated = overrides.get(key);
      const row =
        entry &&
        entry.set_by !== "system" &&
        dated &&
        Math.floor(entry.set_at / 1000) > dated.set_at &&
        dated.from_date === "0000-01-01"
          ? undefined
          : dated;
      if (fullSet && local?.pinned) {
        return entry?.value
          ? {
              value: JSON.parse(entry.value),
              source: entry.citation,
              origin: local.id,
            }
          : null;
      }
      if (row?.state === "unset") return null;
      if (row?.state === "value" && row.value) {
        const value = JSON.parse(row.value);
        if (checkValue(key, value, row.schema_version)) return null;
        return {
          value,
          source: null,
          origin: `override:${book}:${row.from_date}`,
        };
      }
      if (
        local &&
        (fullSet || (entry && entry.set_by !== "system")) &&
        row?.state !== "book"
      ) {
        return entry?.value
          ? {
              value: JSON.parse(entry.value),
              source: entry.citation ?? published?.source ?? null,
              origin: local.id,
            }
          : null;
      }
      return useBook ? published : null;
    },
  };
}
export function resolvedValue<T>(rules: Effective, key: RuleKey): T | null {
  return (rules.claim(key)?.value as T) ?? null;
}
