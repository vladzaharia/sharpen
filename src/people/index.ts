/**
 * The People page's list: one light entry for each human, built from a fixed number of statements
 * and then searched, filtered, sorted and counted in memory. Facts about a person come from
 * `facts.ts`; only the page shown is filled with the rest.
 */
import { openWarningPeople } from "../team/discipline-record";
import {
  currentRoster,
  isStrongMatch,
  numbersToPick,
  playerTarget,
  type RosterRow,
} from "../team/league/matching";
import { type PersonFacts, personFacts } from "../team/list-people";
import { statusOf } from "../team/players";
import { rankedPositions, type SkaterPosition } from "../team/positions";
import type { RankRoles } from "../team/ranks";
import {
  type KnownSigns,
  knownFrom,
  leagueSign,
  numbersOf,
  placesOf,
  sameNumber,
  spellingsOf,
} from "./facts";
import { leagueRowRef } from "./ref";

type Sql = Pick<SqlStorage, "exec">;

export const PAGE_SIZE = 100;

/** What the viewer is: a manager with Teams on sees both halves; a sharpener also sees hollows. */
export type PeopleViewer = { manager: boolean; sharpener: boolean };

export const PEOPLE_SHOWS = [
  "players",
  "decide",
  "unlinked",
  "suspended",
  "likely",
  "not-on-league",
  "conflict",
  "hidden",
  "letters",
  "registered",
] as const;
export type PeopleShow = (typeof PEOPLE_SHOWS)[number];
export const KNOWN = ["discord", "league", "league-only"] as const;
export type Known = (typeof KNOWN)[number];

export type PeopleState =
  | "conflict"
  | "review"
  | "waiting"
  | "suspended"
  | "likely"
  | "left"
  | "not-on-league"
  | "unlinked"
  | "unregistered"
  | "hidden";

export type PeopleRow = Partial<PersonFacts> & {
  /** `people.id`, or `league-<digest>` for a league player nobody holds. */
  ref: string;
  personId: string | null;
  name: string;
  number: string;
  discord: { id: string; name: string; avatar: string | null } | null;
  teams: string[];
  /** A team typed on the profile, where no team of the server's is theirs. */
  team: string;
  state: PeopleState | null;
  registeredAt: number | null;
  known: KnownSigns;
  /** Sharpeners only. */
  currentHollow?: string;
  preferredHollow?: string;
  /** Managers only, for the page shown. */
  positions?: string;
};

type Entry = PeopleRow & {
  search: string[];
  shows: Set<PeopleShow>;
  onLeague: boolean;
  /** A member who left with nothing held here: found by search only. */
  gone: boolean;
  /** One strong suggestion that nothing contests. */
  strong: boolean;
};

export type PeopleSettings = RankRoles;

export type PeopleContext = {
  sql: Sql;
  viewer: PeopleViewer;
  settings: PeopleSettings;
  now: number;
  today: string;
  /** The teams whose league source reads rosters; every team when left out. */
  rosterTeams?: ReadonlySet<string>;
};

type Account = {
  id: string;
  team_override: string;
  team_id: string | null;
  team_name: string | null;
  discord_id: string | null;
  member: string | null;
  avatar: string | null;
  gone_at: number | null;
  registered_at: number | null;
  current_hollow: string | null;
  preferred_hollow: string | null;
  roles: string | null;
};

/** The Discord half needs no team table, so it is read the same with Teams off. */
function accounts(sql: Sql) {
  return sql
    .exec<Account>(
      `SELECT people.id, people.team_override, people.team_id, teams.name AS team_name, profiles.discord_id,
              members.name AS member, members.avatar, members.gone_at, profiles.registered_at,
              profiles.current_hollow, profiles.preferred_hollow, profiles.roles
       FROM people LEFT JOIN profiles ON profiles.person_id = people.id
       LEFT JOIN members ON members.id = profiles.discord_id LEFT JOIN teams ON teams.id = people.team_id
       WHERE people.merged_into IS NULL ORDER BY people.id, profiles.discord_id`,
    )
    .toArray();
}

const discordOf = (account: Account) =>
  account.discord_id
    ? {
        id: account.discord_id,
        name: account.member ?? "",
        avatar: account.avatar,
      }
    : null;

/** One account speaks for a person with two: one still in the server, then a registered one. */
function onePerPerson(rows: Account[]) {
  const people = new Map<string, Account>();
  const rank = (a: Account) =>
    (a.discord_id && a.gone_at === null ? 2 : 0) + (a.registered_at ? 1 : 0);
  for (const row of rows) {
    const held = people.get(row.id);
    if (!held || rank(row) > rank(held)) people.set(row.id, row);
  }
  return [...people.values()];
}

/** A sharpener's list: the people with an account, and nothing that a team or a league knows. */
function sharpenerEntries({ sql }: PeopleContext): Entry[] {
  const spelled = spellingsOf(sql, undefined, { teamOn: false });
  const worn = numbersOf(sql, undefined, undefined, { teamOn: false });
  return onePerPerson(accounts(sql))
    .filter((account) => account.discord_id)
    .map((account) => {
      const team = account.team_override || account.team_name || "";
      const teams =
        !account.team_override && account.team_id && account.team_name
          ? [account.team_id]
          : [];
      const registered = account.registered_at !== null;
      const gone = account.gone_at !== null && !registered;
      const shows = new Set<PeopleShow>(registered ? ["registered"] : []);
      const known = spelled.get(account.id) ?? [];
      return {
        ref: account.id,
        personId: account.id,
        name: known[0] ?? "Player",
        number: worn.get(account.id) ?? "",
        discord: discordOf(account),
        teams,
        team,
        state: registered ? null : "unregistered",
        registeredAt: account.registered_at,
        currentHollow: account.current_hollow ?? "",
        preferredHollow: account.preferred_hollow ?? "",
        search: [...known, account.member ?? "", team],
        shows,
        known: {
          discord: account.member ?? "",
          league: null,
          missing: null,
        },
        onLeague: false,
        gone,
        strong: false,
      };
    });
}

function managerEntries(context: PeopleContext): Entry[] {
  const { sql, viewer, rosterTeams } = context;
  const people = onePerPerson(accounts(sql));
  const spelled = spellingsOf(sql);
  const worn = numbersOf(sql);
  const places = placesOf(
    sql,
    people.map((p) => p.id),
  );
  const teamNames = new Map(
    sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM teams")
      .toArray()
      .map((t) => [t.id, t.name]),
  );
  const withRole = new Set(
    sql
      .exec<{ team_id: string }>("SELECT DISTINCT team_id FROM team_roles")
      .toArray()
      .map((row) => row.team_id),
  );
  const roster = currentRoster(sql);
  const onRoster = new Map<string, RosterRow[]>();
  for (const row of roster) {
    const target = playerTarget(row.provider, row.league_ref, row.player_ref);
    onRoster.set(target, [...(onRoster.get(target) ?? []), row]);
  }
  const rosterLinked = new Set(roster.map((row) => row.team_id));
  for (const row of sql
    .exec<{ team_id: string }>(
      "SELECT DISTINCT team_id FROM available_league_links WHERE conflict IS NULL",
    )
    .toArray())
    rosterLinked.add(row.team_id);
  const reads = (teamIds: readonly string[]) =>
    !rosterTeams ||
    !teamIds.length ||
    teamIds.some((id) => rosterTeams.has(id));
  const links = new Map<string, { target: string; conflict: boolean }[]>();
  const holderOf = new Map<string, string>();
  for (const row of sql
    .exec<{
      person_id: string;
      provider: string;
      league_ref: string;
      player_ref: string;
      conflict: string | null;
    }>(
      "SELECT person_id, provider, league_ref, player_ref, conflict FROM player_league_links",
    )
    .toArray()) {
    const target = playerTarget(row.provider, row.league_ref, row.player_ref);
    holderOf.set(target, row.person_id);
    links.set(row.person_id, [
      ...(links.get(row.person_id) ?? []),
      { target, conflict: row.conflict !== null },
    ]);
  }
  const live = new Set(people.map((p) => p.id));
  const suggestions = new Map<
    string,
    { target: string; evidence: string; claim: boolean }[]
  >();
  const suggestedFor = new Map<string, number>();
  for (const s of sql
    .exec<{
      subject_id: string;
      target_ref: string;
      evidence: string;
      source: string;
    }>(
      "SELECT subject_id, target_ref, evidence, source FROM link_suggestions WHERE kind = 'player-league' AND dismissed_at IS NULL",
    )
    .toArray()) {
    if (!live.has(s.subject_id)) continue;
    suggestedFor.set(s.target_ref, (suggestedFor.get(s.target_ref) ?? 0) + 1);
    suggestions.set(s.subject_id, [
      ...(suggestions.get(s.subject_id) ?? []),
      {
        target: s.target_ref,
        evidence: s.evidence,
        claim: s.source === "claim",
      },
    ]);
  }
  const flags = new Map(
    sql
      .exec<{ subject: string; flag: string }>(
        "SELECT subject, flag FROM review_flags",
      )
      .toArray()
      .map((f) => [f.subject, f.flag]),
  );
  const suspended = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT DISTINCT person_id FROM suspensions WHERE state = 'active'",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const likely = new Set(
    openWarningPeople(sql, context.today).map((row) => row.person_id),
  );

  const entries: Entry[] = [];
  for (const p of people) {
    const mine = places.get(p.id) ?? [];
    const teams = mine.map((place) => place.teamId);
    const held = links.get(p.id) ?? [];
    const seen = suggestions.get(p.id) ?? [];
    if (!p.discord_id && !teams.length && !held.length && !seen.length)
      continue;
    const byHand = mine.some((place) => place.hand);
    const flag = flags.get(`person:${p.id}`);
    const linkTeams = held.flatMap((l) =>
      (onRoster.get(l.target) ?? []).map((row) => row.team_id),
    );
    const status = statusOf({
      ignored: flag === "ignore",
      readsRoster: reads([...teams, ...linkTeams]),
      conflict:
        held.some((l) => l.conflict) ||
        seen.length > 1 ||
        seen.some(
          (s) =>
            (suggestedFor.get(s.target) ?? 0) > 1 || holderOf.has(s.target),
        ),
      seen: seen.length,
      discord: !!p.discord_id,
      byHand,
      notOnLeague: false,
    });
    const account = !!p.discord_id;
    const gone = account && p.gone_at !== null;
    const onLeague = held.length > 0 || mine.some((place) => place.league);
    // Missing where it is expected: the league on a team that reads a roster, the account on a placed player.
    const unlinked =
      flag !== "non-league" &&
      reads(teams) &&
      (mine.some(
        (place) =>
          !held.length &&
          !seen.length &&
          knownFrom(place, {
            role: withRole.has(place.teamId),
            roster: rosterLinked.has(place.teamId),
          }).missing === "league",
      ) ||
        (!account && (byHand || held.length > 0)));
    const notOnLeague =
      held.length > 0 &&
      !linkTeams.length &&
      rosterLinked.size > 0 &&
      reads(teams);
    const claim = seen.some((s) => s.claim);
    const shows = new Set<PeopleShow>();
    if (status === "conflict") shows.add("conflict").add("decide");
    if (status === "review") shows.add("decide");
    if (suspended.has(p.id)) shows.add("suspended");
    if (likely.has(p.id)) shows.add("likely");
    if (notOnLeague) shows.add("not-on-league");
    if (unlinked) shows.add("unlinked");
    if (teams.length) shows.add("players");
    if (p.registered_at !== null) shows.add("registered");
    const state: PeopleState | null =
      status === "ignored"
        ? "hidden"
        : status === "conflict"
          ? "conflict"
          : status === "review"
            ? claim
              ? "waiting"
              : "review"
            : suspended.has(p.id)
              ? "suspended"
              : likely.has(p.id)
                ? "likely"
                : gone && (teams.length || held.length)
                  ? "left"
                  : notOnLeague
                    ? "not-on-league"
                    : unlinked
                      ? "unlinked"
                      : null;
    const known = spelled.get(p.id) ?? [];
    const team =
      !teams.length && (p.team_override || p.team_name)
        ? p.team_override || (p.team_name ?? "")
        : "";
    const only = seen.length === 1 ? seen[0] : undefined;
    const rostered = held.flatMap((l) => onRoster.get(l.target) ?? [])[0];
    const link = held.find((l) => onRoster.has(l.target)) ?? held[0];
    const league = link
      ? leagueSign(
          link.target.split(":")[0] ?? "",
          rostered?.roster_number ?? "",
        )
      : null;
    entries.push({
      ref: p.id,
      personId: p.id,
      name: known[0] ?? "Player",
      number: worn.get(p.id) ?? "",
      discord: discordOf(p),
      teams,
      team,
      state,
      registeredAt: p.registered_at,
      known: {
        // Somebody who left the server has no sign beside the word that says so.
        discord: account && !gone ? (p.member ?? "") : null,
        league,
        missing: unlinked ? (account ? "league" : "discord") : null,
      },
      ...(viewer.sharpener
        ? {
            currentHollow: p.current_hollow ?? "",
            preferredHollow: p.preferred_hollow ?? "",
          }
        : {}),
      search: [
        ...known,
        p.member ?? "",
        team,
        ...teams.map((id) => teamNames.get(id) ?? ""),
        ...held.flatMap((l) =>
          (onRoster.get(l.target) ?? []).map((row) => row.league_team ?? ""),
        ),
      ],
      shows: status === "ignored" ? new Set<PeopleShow>(["hidden"]) : shows,
      onLeague,
      gone: gone && p.registered_at === null && !teams.length && !held.length,
      strong:
        status === "review" &&
        !!only &&
        isStrongMatch(JSON.parse(only.evidence) as string[]),
    });
  }
  // Current league players nobody holds, unless a suggestion already shows them on a person's row.
  const numberOf = numbersToPick(sql);
  for (const [target, rows] of onRoster) {
    if (holderOf.has(target) || suggestedFor.has(target)) continue;
    const first = rows[0] as RosterRow;
    const teams = [...new Set(rows.map((row) => row.team_id))];
    const hidden = flags.get(`league:${target}`) === "ignore";
    const number = numberOf(first);
    entries.push({
      ref: leagueRowRef(`league:${target}`),
      personId: null,
      name: first.name,
      number,
      discord: null,
      teams,
      team: "",
      state: hidden ? "hidden" : "unlinked",
      registeredAt: null,
      known: {
        discord: null,
        league: leagueSign(first.provider, number),
        missing: "discord",
      },
      search: [first.name, ...rows.map((row) => row.league_team ?? "")].concat(
        teams.map((id) => teamNames.get(id) ?? ""),
      ),
      shows: new Set<PeopleShow>(hidden ? ["hidden"] : ["players", "unlinked"]),
      onLeague: true,
      gone: false,
      strong: false,
    });
  }
  return entries;
}

/** Everybody the viewer may see, with letters for a manager. */
export function peopleEntries(context: PeopleContext): Entry[] {
  if (!context.viewer.manager) return sharpenerEntries(context);
  return personFacts(
    context.sql,
    context.settings,
    context.now,
    managerEntries(context),
  ).map((entry) => {
    if (Object.keys(entry.letters).length) entry.shows.add("letters");
    if (entry.waiting) {
      entry.shows.add("letters");
      // With an account it is a manager's to confirm; without one it waits for the link.
      if (entry.discord) {
        entry.shows.add("decide");
        if (entry.state !== "conflict" && entry.state !== "review")
          entry.state = "waiting";
      }
    }
    return entry;
  });
}

export type PeopleQuery = {
  q?: string;
  /** A team id, or `none`. */
  team?: string;
  known?: Known;
  show?: PeopleShow;
  sort?: "name" | "number" | Stat;
  dir?: "asc" | "desc";
  offset: number;
};

const SORTS = ["name", "number"] as const;
/** What a season counts. Only a manager is shown it, so only a manager sorts by it. */
const STATS = ["games", "goals", "assists"] as const;
type Stat = (typeof STATS)[number];

const SHARPENER_SHOWS = new Set<PeopleShow>(["registered"]);

/** An unknown value, or a filter this viewer does not get, is dropped. */
export function peopleQuery(
  asked: Record<string, string | null | undefined>,
  viewer: PeopleViewer,
): PeopleQuery {
  const one = <T extends string>(
    value: string | null | undefined,
    allowed: readonly T[],
  ) => allowed.find((item) => item === value);
  const show = one(asked.show, PEOPLE_SHOWS);
  const offset = Number(asked.offset ?? 0);
  return {
    q: asked.q?.trim().slice(0, 100) || undefined,
    team: asked.team || undefined,
    known: viewer.manager ? one(asked.known, KNOWN) : undefined,
    show:
      show && (viewer.manager || SHARPENER_SHOWS.has(show)) ? show : undefined,
    sort: one(asked.sort, viewer.manager ? [...SORTS, ...STATS] : SORTS),
    dir: one(asked.dir, ["asc", "desc"] as const),
    offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0,
  };
}

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const byName = (a: Entry, b: Entry) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
  a.ref.localeCompare(b.ref);

/** Without a column chosen, what a manager has to decide comes first. */
function order(query: PeopleQuery) {
  const sign = query.dir === "desc" ? -1 : 1;
  if (query.sort === "name") return (a: Entry, b: Entry) => sign * byName(a, b);
  if (query.sort === "number")
    return (a: Entry, b: Entry) => {
      // Somebody without a number stands last either way.
      if (!a.number || !b.number)
        return Number(!a.number) - Number(!b.number) || byName(a, b);
      return sign * (Number(a.number) - Number(b.number)) || byName(a, b);
    };
  const stat = query.sort;
  if (stat)
    return (a: Entry, b: Entry) => {
      // Somebody without a count stands last either way.
      const [mine, theirs] = [a.stats?.[stat] ?? null, b.stats?.[stat] ?? null];
      if (mine === null || theirs === null)
        return Number(mine === null) - Number(theirs === null) || byName(a, b);
      return sign * (mine - theirs) || byName(a, b);
    };
  return (a: Entry, b: Entry) =>
    Number(b.shows.has("decide")) - Number(a.shows.has("decide")) ||
    byName(a, b);
}

function matches(entry: Entry, q: string) {
  const asked = q.replace(/^#/, "");
  return (
    sameNumber(entry.number, asked) ||
    entry.search.some((value) => fold(value).includes(fold(q)))
  );
}

/** The rows of a question, the whole total, and how many each filter would leave. */
export function searchPeople(entries: Entry[], query: PeopleQuery) {
  const asked = entries.filter((entry) =>
    query.q ? matches(entry, query.q) : !entry.gone,
  );
  const onTeam = (entry: Entry, team: string) =>
    team === "none" ? !entry.teams.length : entry.teams.includes(team);
  const narrowed = asked.filter((entry) => {
    if (query.known === "discord") return !!entry.discord;
    if (query.known === "league") return entry.onLeague;
    if (query.known === "league-only") return entry.onLeague && !entry.discord;
    return true;
  });
  const within = narrowed.filter(
    (entry) => !query.team || onTeam(entry, query.team),
  );
  const visible = within.filter((entry) => !entry.shows.has("hidden"));
  const counts = Object.fromEntries(
    PEOPLE_SHOWS.map((show) => [
      show,
      (show === "hidden" ? within : visible).filter((e) => e.shows.has(show))
        .length,
    ]),
  ) as Record<PeopleShow, number>;
  const found = (query.show === "hidden" ? within : visible).filter(
    (entry) => !query.show || entry.shows.has(query.show),
  );
  found.sort(order(query));
  // What choosing a team chip would leave: everything else stays as it is.
  const choosable = narrowed.filter((entry) =>
    query.show === "hidden"
      ? entry.shows.has("hidden")
      : !entry.shows.has("hidden") &&
        (!query.show || entry.shows.has(query.show)),
  );
  const teamCount = (team: string) =>
    choosable.filter((entry) => onTeam(entry, team)).length;
  return {
    page: found.slice(query.offset, query.offset + PAGE_SIZE),
    total: found.length,
    all: visible.length,
    /** For the chip that clears every filter. */
    everybody: asked.filter((entry) => !entry.shows.has("hidden")).length,
    teamCount,
    counts,
  };
}

/** The entry without what only the search and the filters read. */
export function peopleRow({
  search: _search,
  shows: _shows,
  onLeague: _onLeague,
  gone: _gone,
  strong: _strong,
  ...row
}: Entry): PeopleRow {
  return row;
}

/** The positions of the rows shown, in two statements. */
export function withPositions(sql: Sql, rows: PeopleRow[]) {
  const ids = JSON.stringify(rows.flatMap((row) => row.personId ?? []));
  const kinds = new Map(
    sql
      .exec<{ person_id: string; team_id: string; kind: "skater" | "goalie" }>(
        "SELECT person_id, team_id, kind FROM player_kinds WHERE person_id IN (SELECT value FROM json_each(?))",
        ids,
      )
      .toArray()
      .map((r) => [`${r.person_id}:${r.team_id}`, r.kind]),
  );
  const ranked = new Map<string, SkaterPosition[]>();
  for (const r of sql
    .exec<{ person_id: string; position: SkaterPosition }>(
      "SELECT person_id, position FROM position_ranks WHERE person_id IN (SELECT value FROM json_each(?)) AND rank IS NOT NULL AND position <> 'G' ORDER BY rank",
      ids,
    )
    .toArray())
    ranked.set(r.person_id, [...(ranked.get(r.person_id) ?? []), r.position]);
  return rows.map((row) => {
    const id = row.personId;
    if (!id) return { ...row, positions: "" };
    // One team shown: that team's answer; otherwise the person's own.
    const team = row.teams.length === 1 ? row.teams[0] : "";
    const kind = kinds.get(`${id}:${team}`) ?? kinds.get(`${id}:`) ?? null;
    return {
      ...row,
      positions: rankedPositions(
        kind,
        kind === "goalie" ? [] : (ranked.get(id) ?? []),
      )
        .map((r) => r.position)
        .join(" › "),
    };
  });
}
