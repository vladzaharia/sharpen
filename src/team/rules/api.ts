import type { Access } from "../../core/access";
import { InputError } from "../../errors";
import { fileChangedKey } from "../league/rules-file";
import { searchRules } from "./search";
import { RULE_TOPICS } from "./seed/types";
import {
  type Bound,
  boundSets,
  getSet,
  listRules,
  listSets,
  rulesReady,
  ruleValues,
} from "./store";

type Sql = Pick<SqlStorage, "exec">;

/** The reference behind `/api/team/rules?season=&set=&q=&topic=`: any member reads; drafts and values to change are for administrators. */
export function rulesView(
  sql: Sql,
  access: Pick<Access, "administrator" | "manager">,
  query: { season?: string; set?: string; q?: string; topic?: string },
  kv?: Pick<SyncKvStorage, "get">,
) {
  if (!rulesReady(sql)) throw new InputError("Rules are unavailable.");
  let sets: Bound = boundSets(sql, query.season);
  if (query.set) {
    const chosen = getSet(sql, query.set);
    if (
      chosen?.authority !== "league" ||
      (!access.administrator &&
        chosen.state !== "published" &&
        chosen.id !== sets.league?.id)
    )
      throw new InputError("Rule set not found.", undefined, undefined);
    sets = { ...sets, league: chosen };
  }
  const topic = RULE_TOPICS.find((t) => t === query.topic);
  const all = listRules(sql, sets);
  const entries = searchRules(
    topic ? all.filter((e) => e.topic === topic) : all,
    query.q ?? "",
  );
  return {
    sets: listSets(sql, access.administrator),
    league: sets.league,
    usah: sets.usah,
    /** The sets shown, in the order they are listed: each one's own title heads its rules. */
    groups: [sets.league, sets.usah].flatMap((one) =>
      one ? [{ id: one.id, title: one.title, url: one.source_url }] : [],
    ),
    topics: RULE_TOPICS,
    entries,
    values:
      sets.league && access.administrator
        ? ruleValues(sql, sets.league.id)
        : [],
    canEdit: access.administrator,
    canBind: access.manager,
    fileChanged:
      sets.league && access.administrator && kv
        ? kv.get(fileChangedKey(sets.league.id)) !== undefined
        : false,
  };
}
