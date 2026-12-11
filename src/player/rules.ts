import { InputError } from "../errors";
import { rankRules, ruleSource } from "../team/rules/search";
import {
  boundSets,
  listRules,
  ruleGroups,
  rulesReady,
  seedRules,
} from "../team/rules/store";
import type { PlayerCtx } from "./games";
import type { PlayerRules } from "./views";

/**
 * The rules lookup of Discord's `/rules`, for the Player app: the server's published
 * rulebook, the entries that match the words typed with the closest titles first.
 */
export function rulesView(
  ctx: PlayerCtx,
  params: Record<string, string | undefined>,
): PlayerRules {
  seedRules(ctx.core.storage);
  const sql = ctx.sql;
  if (!rulesReady(sql)) throw new InputError("Rules are unavailable.");
  const sets = boundSets(sql);
  const entries = rankRules(listRules(sql, sets, "reference"), params.q ?? "");
  // The same link Discord's All rules button opens.
  const url = (sets.league ?? sets.usah)?.source_url;
  return {
    groups: ruleGroups(sets),
    rulebookUrl: url?.startsWith("https://") ? url : null,
    entries: entries.map((entry) => ({
      key: entry.key,
      rule_set_id: entry.rule_set_id,
      topic: entry.topic,
      title: entry.title,
      body: entry.body,
      source: ruleSource(entry),
      url: entry.url,
      leagueDecides: entry.league_decides === 1,
      replaces: entry.replaces,
      overriddenBy: entry.overriddenBy,
    })),
  };
}
