import { federationName, type RuleLink } from "./catalogue";
import { KHL_2026_09_15 } from "./seed/khl-2026-09-15";
import { RULE_TOPICS, type SeedSet } from "./seed/types";
import { USAH_2025_29 } from "./seed/usah-2025-29";
import { VALUE_KEYS, validateValue } from "./values";

type Sql = Pick<SqlStorage, "exec">;

export const SEED_SETS: SeedSet[] = [KHL_2026_09_15, USAH_2025_29];

export const seedForBook = (book: string) =>
  SEED_SETS.find((set) => (set.provider ?? set.authority) === book);

export type RuleSet = {
  id: string;
  authority: "league" | "usah";
  provider: string | null;
  league_ref: string | null;
  title: string;
  revision_label: string;
  source_url: string;
  source_sha256: string;
  page_offset: number;
  state: "draft" | "published" | "retired";
  seed: string | null;
  created_by: string;
  created_at: number;
  published_by: string | null;
  published_at: number | null;
  version: number;
};
export type RuleEntry = {
  rule_set_id: string;
  key: string;
  topic: (typeof RULE_TOPICS)[number];
  title: string;
  body: string;
  citation: string;
  page: number;
  source_url?: string | null;
  source_page_offset?: number | null;
  variation_keys?: string | null;
  league_decides: number;
  overrides: string | null;
  sort: number;
  seed_title: string | null;
  seed_body: string | null;
  edited_by: string | null;
  edited_at: number | null;
  version: number;
};
/** An entry as a reader sees it. */
export type RuleView = RuleEntry & {
  group: "league" | "usah";
  /** The league's provider id, null for USA Hockey. */
  provider: string | null;
  /** Title or text differs from the shipped one. */
  edited: boolean;
  /** The PDF link: the set's file opened at the page. */
  url: string;
  /** The USA Hockey rule a league entry replaces: its key, or its section ("401(b)"). */
  replaces: string | null;
  related?: RuleLink[];
};

/** The tables come from the team migrations and are absent while the module could not migrate. */
export const rulesReady = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'rule_sets'").toArray()
    .length > 0;

const published = (
  sql: Sql,
  authority: "league" | "usah",
  provider: string | null,
  leagueRef: string | null,
) =>
  sql
    .exec<RuleSet>(
      `SELECT * FROM rule_sets WHERE authority = ? AND state = 'published' AND provider IS ? AND league_ref IS ? ORDER BY published_at DESC, created_at DESC, id LIMIT 1`,
      authority,
      provider,
      leagueRef,
    )
    .toArray()[0] ?? null;

/**
 * Adds missing catalogue revisions and advances only stock publications.
 * Custom publications and explicit season pins retain their revisions.
 */
export function seedRules(
  storage: DurableObjectStorage,
  now = Date.now(),
  seeds: readonly SeedSet[] = SEED_SETS,
) {
  const sql = storage.sql;
  if (!rulesReady(sql)) return;
  for (const seed of seeds) {
    if (
      sql.exec("SELECT 1 FROM rule_sets WHERE id = ?", seed.id).toArray().length
    )
      continue;
    storage.transactionSync(() => {
      const current = published(
        sql,
        seed.authority,
        seed.provider,
        seed.leagueRef,
      );
      // Only the previous stock publication advances automatically. Retired sets
      // remain addressable by their season pins, and a custom publication stays active.
      const advances =
        current &&
        seed.previousIds.includes(current.id) &&
        current.seed === current.id &&
        current.created_by === "system";
      if (advances)
        sql.exec(
          "UPDATE rule_sets SET state = 'retired' WHERE id = ?",
          current.id,
        );
      const first = !current || advances;
      sql.exec(
        `INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, page_offset, state, seed, created_by, created_at, published_by, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'system', ?, ?, ?)`,
        seed.id,
        seed.authority,
        seed.provider,
        seed.leagueRef,
        seed.title,
        seed.revisionLabel,
        seed.sourceUrl,
        seed.sourceSha256,
        seed.pageOffset,
        first ? "published" : "draft",
        seed.id,
        now,
        first ? "system" : null,
        first ? now : null,
      );
      for (const [index, entry] of seed.entries.entries())
        sql.exec(
          `INSERT INTO rule_entries (rule_set_id, key, topic, title, body, citation, page, league_decides, overrides, sort, seed_title, seed_body, source_url, source_page_offset, variation_keys)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seed.id,
          entry.key,
          entry.topic,
          entry.title,
          entry.body,
          entry.citation,
          entry.page,
          entry.leagueDecides ? 1 : 0,
          entry.overrides ?? null,
          (index + 1) * 10,
          entry.title,
          entry.body,
          entry.source?.url ?? null,
          entry.source?.pageOffset ?? null,
          entry.varies?.length ? JSON.stringify(entry.varies) : null,
        );
      for (const value of seed.values)
        sql.exec(
          "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at) VALUES (?, ?, ?, ?, 'system', ?)",
          seed.id,
          value.key,
          validateValue(value.key, value.value),
          value.entryKey,
          now,
        );
    });
  }
}

export const getSet = (sql: Sql, id: string) =>
  sql.exec<RuleSet>("SELECT * FROM rule_sets WHERE id = ?", id).toArray()[0] ??
  null;

/** Every set a reader may choose between: drafts only for those who edit. */
export function listSets(sql: Sql, includeDrafts: boolean) {
  return sql
    .exec<RuleSet>(
      `SELECT * FROM rule_sets WHERE state = 'published' OR (? AND state = 'draft') ORDER BY authority, COALESCE(published_at, created_at) DESC, id`,
      includeDrafts ? 1 : 0,
    )
    .toArray();
}

/** A season: `provider:leagueRef:seasonRef`. */
export function parseSeason(season: string) {
  const [provider, leagueRef, seasonRef, ...rest] = season.split(":");
  if (!provider || !leagueRef || !seasonRef || rest.length) return null;
  return { provider, leagueRef, seasonRef };
}

export type Bound = { league: RuleSet | null; usah: RuleSet | null };

/** Reader-visible publications, with each league identified under its national federation. */
export function ruleGroups(sets: Bound) {
  return [sets.league, sets.usah].flatMap((set) =>
    set
      ? [
          {
            id: set.id,
            title: set.title,
            url: set.source_url,
            federation: federationName(
              set.authority === "usah" ? "usah" : set.provider,
              set.title,
            ),
          },
        ]
      : [],
  );
}

/**
 * The sets that apply: the league set the season is bound to, else the
 * league's latest published (no season: the latest published of any league),
 * with USA Hockey's latest published beneath it.
 */
export function boundSets(sql: Sql, season?: string | null): Bound {
  const usah = published(sql, "usah", null, null);
  const parsed = season ? parseSeason(season) : null;
  if (parsed) {
    const bound = sql
      .exec<RuleSet>(
        `SELECT rule_sets.* FROM season_rule_sets JOIN rule_sets ON rule_sets.id = season_rule_sets.rule_set_id WHERE season_rule_sets.provider = ? AND season_rule_sets.league_ref = ? AND season_rule_sets.season_ref = ?`,
        parsed.provider,
        parsed.leagueRef,
        parsed.seasonRef,
      )
      .toArray()[0];
    return {
      league:
        bound ?? published(sql, "league", parsed.provider, parsed.leagueRef),
      usah,
    };
  }
  const latest = sql
    .exec<RuleSet>(
      "SELECT * FROM rule_sets WHERE authority = 'league' AND state = 'published' ORDER BY published_at DESC, created_at DESC, id LIMIT 1",
    )
    .toArray()[0];
  return { league: latest ?? null, usah };
}

/** A USA Hockey citation's section, "401(b)" of "401(b), p.83". */
const section = (citation: string) => citation.split(",")[0] ?? "";

const topicOrder = (topic: string) => RULE_TOPICS.indexOf(topic as never);

function view(set: RuleSet, group: "league" | "usah", e: RuleEntry): RuleView {
  return {
    ...e,
    group,
    provider: set.provider,
    edited:
      e.seed_title !== null &&
      e.seed_body !== null &&
      (e.title !== e.seed_title || e.body !== e.seed_body),
    url: `${e.source_url ?? set.source_url}#page=${e.page + (e.source_page_offset ?? set.page_offset)}`,
    replaces: e.overrides,
  };
}

const entriesOf = (sql: Sql, id: string) =>
  sql
    .exec<RuleEntry>("SELECT * FROM rule_entries WHERE rule_set_id = ?", id)
    .toArray();

/** Effective rules exclude replaced national entries. The reference library keeps both source texts and labels the applicable league rule. */
export function listRules(
  sql: Sql,
  sets: Bound,
  mode: "effective" | "reference" = "effective",
): RuleView[] {
  const from = (set: RuleSet | null, group: RuleView["group"]) =>
    set
      ? entriesOf(sql, set.id)
          .sort(
            (a, b) =>
              topicOrder(a.topic) - topicOrder(b.topic) || a.sort - b.sort,
          )
          .map((entry) => view(set, group, entry))
      : [];
  const league = from(sets.league, "league");
  const replacements = new Map(
    league.flatMap((entry) =>
      entry.overrides ? [[entry.overrides, entry] as const] : [],
    ),
  );
  const national = from(sets.usah, "usah");
  const nationalByKey = new Map(national.map((row) => [row.key, row]));
  for (const local of league) {
    if (!local.variation_keys) continue;
    for (const key of JSON.parse(local.variation_keys) as string[]) {
      const parent = nationalByKey.get(key);
      if (!parent) continue;
      local.related ??= [];
      local.related.push({
        label: "National rule",
        title: parent.title,
        url: parent.url,
        key: parent.key,
        rule_set_id: parent.rule_set_id,
      });
      parent.related ??= [];
      parent.related.push({
        label: "Local variation",
        title: local.title,
        url: local.url,
        key: local.key,
        rule_set_id: local.rule_set_id,
      });
    }
  }
  const visible = national.filter((entry) => {
    const replacement =
      replacements.get(entry.key) ?? replacements.get(section(entry.citation));
    if (!replacement) return true;
    if (mode === "effective") return false;
    entry.related ??= [];
    entry.related.unshift({
      label: "League rule",
      title: replacement.title,
      url: replacement.url,
      key: replacement.key,
      rule_set_id: replacement.rule_set_id,
    });
    return true;
  });
  return [...league, ...visible];
}

/** The rule a check needs: the league's entry, else USA Hockey's, else none. */
export function ruleFor(sql: Sql, sets: Bound, key: string): RuleView | null {
  const found = listRules(sql, sets);
  return (
    found.find((e) => e.key === key && e.group === "league") ??
    found.find((e) => e.key === key) ??
    null
  );
}

export type ValueView = {
  key: string;
  /** The stored JSON text; null while unset. */
  value: string | null;
  entryKey: string | null;
  setBy: string | null;
  setAt: number | null;
  version: number;
};

/** Every known key of the league set, set or unset. */
export function ruleValues(sql: Sql, setId: string): ValueView[] {
  const rows = new Map(
    sql
      .exec<{
        key: string;
        value: string | null;
        entry_key: string;
        set_by: string;
        set_at: number;
        version: number;
      }>("SELECT * FROM rule_values WHERE rule_set_id = ?", setId)
      .toArray()
      .map((r) => [r.key, r]),
  );
  return VALUE_KEYS.map((key) => {
    const row = rows.get(key);
    return {
      key,
      value: row?.value ?? null,
      entryKey: row?.entry_key ?? null,
      setBy: row?.set_by ?? null,
      setAt: row?.set_at ?? null,
      version: row?.version ?? 0,
    };
  });
}

/** One value for checks: the parsed value, or null while unset (the check then follows its unset path). */
export function ruleValue<T = unknown>(
  sql: Sql,
  sets: Bound,
  key: string,
): T | null {
  if (!sets.league) return null;
  const row = sql
    .exec<{ value: string | null }>(
      "SELECT value FROM rule_values WHERE rule_set_id = ? AND key = ?",
      sets.league.id,
      key,
    )
    .toArray()[0];
  return row?.value != null ? (JSON.parse(row.value) as T) : null;
}
