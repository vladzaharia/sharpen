/** The People page's reads: the list, one person, and the matches waiting on a manager. */
import type { Who } from "../team/games";
import { currentRoster, playerTarget } from "../team/league/matching";
import { playersView } from "../team/players";
import {
  type PeopleContext,
  type PeopleShow,
  peopleEntries,
  peopleQuery,
  peopleRow,
  searchPeople,
  withPositions,
} from "./index";
import { leagueRowRef } from "./ref";

const SNOWFLAKE = /^\d{17,20}$/;

export function peopleList(
  context: PeopleContext,
  asked: Record<string, string | null | undefined>,
) {
  const { sql, viewer } = context;
  const query = peopleQuery(asked, viewer);
  const entries = peopleEntries(context);
  const found = searchPeople(entries, query);
  const rows = found.page.map(peopleRow);
  const teams = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray();
  return {
    people: viewer.manager ? withPositions(sql, rows) : rows,
    total: found.total,
    all: found.all,
    offset: query.offset,
    // A viewer is told the count of no filter they do not get.
    counts: viewer.manager
      ? found.counts
      : ({ registered: found.counts.registered } as Partial<
          Record<PeopleShow, number>
        >),
    everybody: found.everybody,
    teams: teams.map((team) => ({ ...team, count: found.teamCount(team.id) })),
    noTeam: found.teamCount("none"),
    /** Strong suggestions nothing contests, across the server whatever is filtered. */
    matches: entries.filter((entry) => entry.strong).length,
    halves: { discord: true, league: viewer.manager },
  };
}

/** The person an address names: a record, a merged one, an account or an unheld league player. */
function holderOf({ sql, viewer }: PeopleContext, ref: string) {
  let id = ref;
  if (SNOWFLAKE.test(ref))
    id =
      sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          ref,
        )
        .toArray()[0]?.person_id ?? ref;
  else if (ref.startsWith("league-")) {
    if (!viewer.manager) return null;
    // Linked or suggested since the address was made: the person who has them now.
    const held = [
      ...sql
        .exec<{ person_id: string; target: string }>(
          "SELECT person_id, provider || ':' || league_ref || ':' || player_ref AS target FROM player_league_links",
        )
        .toArray(),
      ...sql
        .exec<{ person_id: string; target: string }>(
          "SELECT subject_id AS person_id, target_ref AS target FROM link_suggestions WHERE kind = 'player-league' AND dismissed_at IS NULL ORDER BY confidence DESC",
        )
        .toArray(),
    ];
    const current = currentRoster(sql).map((row) =>
      playerTarget(row.provider, row.league_ref, row.player_ref),
    );
    return (
      held.find((row) => leagueRowRef(`league:${row.target}`) === ref)
        ?.person_id ??
      // A held row answers above; anything left on a roster is its own row.
      (current.some((target) => leagueRowRef(`league:${target}`) === ref)
        ? ref
        : null)
    );
  }
  for (let hops = 0; hops < 10; hops++) {
    const next = sql
      .exec<{ merged_into: string | null }>(
        "SELECT merged_into FROM people WHERE id = ?",
        id,
      )
      .toArray()[0]?.merged_into;
    if (!next) break;
    id = next;
  }
  return id;
}

/**
 * One person, under the ref that names them now, or null. A manager also gets their league record:
 * the links, suggestions and history the list leaves out.
 */
export function peoplePerson(context: PeopleContext, who: Who, ref: string) {
  const id = holderOf(context, ref);
  const entry = id
    ? peopleEntries(context).find((item) => item.ref === id)
    : undefined;
  if (!entry) return null;
  const { sql, viewer } = context;
  const [row] = viewer.manager
    ? withPositions(sql, [peopleRow(entry)])
    : [peopleRow(entry)];
  if (!viewer.manager) return { ref: entry.ref, person: row };
  const record = playersView(
    sql,
    who,
    entry.state === "hidden" ? { status: "ignored" } : {},
    context.today,
    context.rosterTeams,
  )?.players.find((player) =>
    entry.personId
      ? player.personId === entry.personId
      : leagueRowRef(player.key) === entry.ref,
  );
  return { ref: entry.ref, person: row, record: record ?? null };
}
