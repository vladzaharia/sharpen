import { RULES_PUBLISHED_LOCKED } from "../../copy";
import type { Access } from "../../core/access";
import { InputError } from "../../errors";
import { freezeClosedTeamRules, recountChangedRules } from "../discipline";
import { fileChangedKey } from "../league/rules-file";
import {
  getSet,
  parseSeason,
  type RuleEntry,
  type RuleSet,
  rulesReady,
} from "./store";
import { validateValue } from "./values";

type Sql = Pick<SqlStorage, "exec">;
type Payload = Record<string, unknown>;

/** The rule actions, as they are named on the dispatcher. */
export const RULE_ACTIONS = [
  "rule-entry-save",
  "rule-entry-restore",
  "rule-value-set",
  "rule-set-copy",
  "rule-set-publish",
  "season-rules",
] as const;
export const isRuleAction = (action: unknown) =>
  RULE_ACTIONS.includes(action as never);

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function audit(
  sql: Sql,
  subject: string,
  before: unknown,
  after: unknown,
  actorId: string,
  now: number,
) {
  sql.exec(
    "INSERT INTO team_audit (subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?)",
    subject,
    JSON.stringify(before),
    JSON.stringify(after),
    actorId,
    now,
  );
}

function openSet(sql: Sql, payload: Payload): RuleSet {
  const set = getSet(sql, text(payload.setId));
  if (!set) throw new InputError("Rule set not found.");
  if (set.state === "retired") throw new InputError("That version is retired.");
  return set;
}
/** Entries and values change on a draft only: what Captains read stays as published until a draft replaces it. */
function draftSet(sql: Sql, payload: Payload): RuleSet {
  const set = openSet(sql, payload);
  if (set.state !== "draft") throw new InputError(RULES_PUBLISHED_LOCKED);
  return set;
}
const entryOf = (sql: Sql, setId: string, key: string) => {
  const entry = sql
    .exec<RuleEntry>(
      "SELECT * FROM rule_entries WHERE rule_set_id = ? AND key = ?",
      setId,
      key,
    )
    .toArray()[0];
  if (!entry) throw new InputError("Rule not found.");
  return entry;
};
/** A stale form is refused rather than written over a newer edit. */
function expect(version: number, payload: Payload) {
  if (payload.expectedVersion !== version)
    throw new InputError("This rule changed. Reload and try again.");
}

/**
 * The rule actions of design 15.6, run inside the Workshop's transaction.
 * Administrators write entries, values and versions; managers bind a season.
 */
export function applyRuleAction(
  sql: Sql,
  access: Pick<Access, "administrator" | "manager">,
  actorId: string,
  payload: Payload,
  now = Date.now(),
  kv?: Pick<SyncKvStorage, "get" | "delete">,
): { setId?: string } {
  const action = String(payload.action);
  if (!rulesReady(sql)) throw new InputError("Rules are unavailable.");
  if (action === "season-rules") {
    if (!access.manager)
      throw new InputError("Only a manager can choose a season's rules.");
    freezeClosedTeamRules(sql, null, Math.floor(now / 1000));
    const result = seasonRules(sql, actorId, payload, now);
    recountChangedRules(sql, Math.floor(now / 1000));
    return result;
  }
  if (!access.administrator)
    throw new InputError("Only an administrator can change the rules.");
  if (action === "rule-entry-save") {
    const set = draftSet(sql, payload);
    const entry = entryOf(sql, set.id, text(payload.key));
    expect(entry.version, payload);
    const title = text(payload.title);
    const body = text(payload.body);
    const citation = text(payload.citation);
    const page = payload.page;
    if (title.length < 1 || title.length > 60)
      throw new InputError("Title is 1 to 60 characters.", "title");
    if (body.length < 1 || body.length > 300)
      throw new InputError("Text is 1 to 300 characters.", "body");
    if (!citation || citation.length > 80)
      throw new InputError("Citation is 1 to 80 characters.", "citation");
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1)
      throw new InputError("Page is a number from 1.", "page");
    if (typeof payload.leagueDecides !== "boolean")
      throw new InputError("Choose whether the league decides.");
    sql.exec(
      `UPDATE rule_entries SET title = ?, body = ?, citation = ?, page = ?, league_decides = ?, edited_by = ?, edited_at = ?, version = version + 1 WHERE rule_set_id = ? AND key = ?`,
      title,
      body,
      citation,
      page,
      payload.leagueDecides ? 1 : 0,
      actorId,
      now,
      set.id,
      entry.key,
    );
    audit(
      sql,
      `rule:${set.id}:${entry.key}`,
      {
        title: entry.title,
        body: entry.body,
        citation: entry.citation,
        page: entry.page,
        leagueDecides: entry.league_decides === 1,
      },
      { title, body, citation, page, leagueDecides: payload.leagueDecides },
      actorId,
      now,
    );
    return {};
  }
  if (action === "rule-entry-restore") {
    const set = draftSet(sql, payload);
    const entry = entryOf(sql, set.id, text(payload.key));
    expect(entry.version, payload);
    if (entry.seed_title === null || entry.seed_body === null)
      throw new InputError("This rule has no shipped text.");
    sql.exec(
      `UPDATE rule_entries SET title = seed_title, body = seed_body, edited_by = NULL, edited_at = NULL, version = version + 1 WHERE rule_set_id = ? AND key = ?`,
      set.id,
      entry.key,
    );
    audit(
      sql,
      `rule:${set.id}:${entry.key}`,
      { title: entry.title, body: entry.body },
      { title: entry.seed_title, body: entry.seed_body, restored: true },
      actorId,
      now,
    );
    return {};
  }
  if (action === "rule-value-set") {
    const set = openSet(sql, payload);
    if (set.authority !== "league")
      throw new InputError("Values belong to a league's rules.");
    const key = text(payload.key);
    const stored = validateValue(key, payload.value);
    const before = sql
      .exec<{ value: string | null; entry_key: string; version: number }>(
        "SELECT value, entry_key, version FROM rule_values WHERE rule_set_id = ? AND key = ?",
        set.id,
        key,
      )
      .toArray()[0];
    expect(before?.version ?? 0, payload);
    const entryKey = text(payload.entryKey) || before?.entry_key || "";
    const known = sql
      .exec(
        "SELECT 1 FROM rule_entries WHERE key = ? AND rule_set_id IN (SELECT id FROM rule_sets WHERE id = ? OR authority = 'usah')",
        entryKey,
        set.id,
      )
      .toArray().length;
    if (!known)
      throw new InputError(
        "Choose the rule this value comes from.",
        "entryKey",
      );
    freezeClosedTeamRules(sql, null, Math.floor(now / 1000));
    sql.exec(
      `INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at, version) VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(rule_set_id, key) DO UPDATE SET value = excluded.value, entry_key = excluded.entry_key, set_by = excluded.set_by, set_at = excluded.set_at, version = version + 1`,
      set.id,
      key,
      stored,
      entryKey,
      actorId,
      now,
    );
    audit(
      sql,
      `rule-value:${set.id}:${key}`,
      before?.value ?? null,
      stored,
      actorId,
      now,
    );
    // What a forfeit counts as changes what every suspended player has served (design 18.6).
    recountChangedRules(sql, Math.floor(now / 1000));
    return {};
  }
  if (action === "rule-set-copy") {
    const set = getSet(sql, text(payload.setId));
    if (!set) throw new InputError("Rule set not found.");
    if (set.state !== "published")
      throw new InputError("Only the published version can be copied.");
    const label = text(payload.revisionLabel);
    if (label.length < 1 || label.length > 40)
      throw new InputError("Revision is 1 to 40 characters.", "revisionLabel");
    const id = crypto.randomUUID();
    sql.exec(
      `INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, page_offset, state, seed, created_by, created_at)
       SELECT ?, authority, provider, league_ref, title, ?, source_url, source_sha256, page_offset, 'draft', NULL, ?, ? FROM rule_sets WHERE id = ?`,
      id,
      label,
      actorId,
      now,
      set.id,
    );
    sql.exec(
      `INSERT INTO rule_entries (rule_set_id, key, topic, title, body, citation, page, league_decides, overrides, sort, seed_title, seed_body, source_url, source_page_offset, variation_keys)
       SELECT ?, key, topic, title, body, citation, page, league_decides, overrides, sort, seed_title, seed_body, source_url, source_page_offset, variation_keys FROM rule_entries WHERE rule_set_id = ?`,
      id,
      set.id,
    );
    sql.exec(
      `INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at)
       SELECT ?, key, value, entry_key, set_by, set_at FROM rule_values WHERE rule_set_id = ?`,
      id,
      set.id,
    );
    audit(
      sql,
      `rule-set:${id}`,
      null,
      { copiedFrom: set.id, label },
      actorId,
      now,
    );
    return { setId: id };
  }
  if (action === "rule-set-publish") {
    const set = openSet(sql, payload);
    expect(set.version, payload);
    if (set.state !== "draft")
      throw new InputError("Only a draft can be published.");
    freezeClosedTeamRules(sql, null, Math.floor(now / 1000));
    const before = sql
      .exec<{ id: string }>(
        "SELECT id FROM rule_sets WHERE state = 'published' AND authority = ? AND provider IS ? AND league_ref IS ?",
        set.authority,
        set.provider,
        set.league_ref,
      )
      .toArray();
    sql.exec(
      `UPDATE rule_sets SET state = 'retired', version = version + 1 WHERE state = 'published' AND authority = ? AND provider IS ? AND league_ref IS ?`,
      set.authority,
      set.provider,
      set.league_ref,
    );
    sql.exec(
      `UPDATE rule_sets SET state = 'published', published_by = ?, published_at = ?, version = version + 1 WHERE id = ?`,
      actorId,
      now,
      set.id,
    );
    // The file read most recently is the one this version answers to: its change is no longer news.
    for (const old of before) {
      const seen = kv?.get(fileChangedKey(old.id));
      if (typeof seen === "string")
        sql.exec(
          "UPDATE rule_sets SET source_sha256 = ? WHERE id = ?",
          seen,
          set.id,
        );
      kv?.delete(fileChangedKey(old.id));
    }
    kv?.delete(fileChangedKey(set.id));
    audit(sql, `rule-set:${set.id}`, set.state, "published", actorId, now);
    recountChangedRules(sql, Math.floor(now / 1000));
    return { setId: set.id };
  }
  throw new InputError("Choose a rule action.");
}

function seasonRules(sql: Sql, actorId: string, payload: Payload, now: number) {
  const season = parseSeason(text(payload.season));
  if (!season) throw new InputError("Choose a season.");
  const known = sql
    .exec<{ removal_version: number }>(
      "SELECT removal_version FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ? AND removed_at IS NULL",
      season.provider,
      season.leagueRef,
      season.seasonRef,
    )
    .toArray()[0];
  if (!known) throw new InputError("Choose a season.");
  if ((payload.version ?? 0) !== known.removal_version)
    throw new InputError("The season changed. Review it again.");
  const before = sql
    .exec<{ rule_set_id: string }>(
      "SELECT rule_set_id FROM season_rule_sets WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      season.provider,
      season.leagueRef,
      season.seasonRef,
    )
    .toArray()[0]?.rule_set_id;
  const subject = `season-rules:${text(payload.season)}`;
  if (payload.setId === null) {
    sql.exec(
      "DELETE FROM season_rule_sets WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      season.provider,
      season.leagueRef,
      season.seasonRef,
    );
    audit(sql, subject, before ?? null, null, actorId, now);
    return {};
  }
  const set = getSet(sql, text(payload.setId));
  if (
    set?.authority !== "league" ||
    set.state !== "published" ||
    set.provider !== season.provider ||
    set.league_ref !== season.leagueRef
  )
    throw new InputError("Choose a published version for this league.");
  sql.exec(
    `INSERT INTO season_rule_sets (provider, league_ref, season_ref, rule_set_id, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, league_ref, season_ref) DO UPDATE SET rule_set_id = excluded.rule_set_id, set_by = excluded.set_by, set_at = excluded.set_at`,
    season.provider,
    season.leagueRef,
    season.seasonRef,
    set.id,
    actorId,
    now,
  );
  audit(sql, subject, before ?? null, set.id, actorId, now);
  return { setId: set.id };
}
