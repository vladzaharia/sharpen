import { InputError } from "../errors";
import { playerFacts } from "../team/rules/facts";
import { rankRules, ruleSource } from "../team/rules/search";
import {
  boundSets,
  listRules,
  ruleGroups,
  rulesReady,
  seedRules,
} from "../team/rules/store";
import { type PlayerCtx, playerTeams } from "./games";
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
    facts: playerFacts(
      sql,
      playerTeams(ctx).map((team) => team.id),
      ctx,
    ),
    groups: ruleGroups(sets),
    rulebookUrl: url?.startsWith("https://") ? url : null,
    entries: entries.map((entry) => ({
      key: entry.key,
      rule_set_id: entry.rule_set_id,
      group: entry.group,
      topic: entry.topic,
      title: entry.title,
      body: entry.body,
      source: ruleSource(entry),
      citation: entry.citation,
      page: entry.page,
      edited: entry.edited,
      url: entry.url,
      leagueDecides: entry.league_decides === 1,
      replaces: entry.replaces,
      related: entry.related,
    })),
  };
}
