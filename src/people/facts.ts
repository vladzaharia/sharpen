/** A fact about a person has one answer, worked out here for every screen and message. */
import { leaguePrint } from "../team/league/hidden";
import { currentRoster } from "../team/league/matching";
import { sourceOf } from "../team/league/sources";

type Sql = Pick<SqlStorage, "exec">;

const NUMBER = /^\d{1,2}$/;

/** Numbers compare as whole numbers: "07" is "7" and "00" is "0". An empty one matches nothing. */
export function sameNumber(a: string, b: string) {
  const x = numberKey(a);
  return x !== "" && x === numberKey(b);
}

/** The key two numbers that compare the same share. */
export const numberKey = (number: string) =>
  number.trim().replace(/^0+(?=\d)/, "");

/** A number as it is saved: "07" is "7", while "00" is a number of its own. */
export const storedNumber = (number: string) =>
  number === "00" ? number : number.replace(/^0+(?=\d)/, "");

/**
 * What the team's tables add to what is known of a person. Where they cannot be read, the person's
 * own stands: sharpening and ice times ask here too, and go on without the Teams module.
 */
function fromTeam<T>(read: () => T, without: T): T {
  try {
    return read();
  } catch (error) {
    console.log(
      JSON.stringify({
        event: "team_read_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return without;
  }
}

/** The teams with a game to come, the one that plays first at the head. */
function comingTeams(sql: Sql, now: number) {
  return sql
    .exec<{ team_id: string }>(
      `SELECT team_id FROM games
       WHERE archived_at IS NULL AND status = 'scheduled' AND kind IN ('game', 'playoff') AND starts_at >= ?
       GROUP BY team_id ORDER BY MIN(starts_at), MIN(id)`,
      now,
    )
    .toArray()
    .map((row) => row.team_id);
}

/** The team of the player's next game, or the first one while nothing is scheduled. */
export function nextTeam(sql: Sql, teamIds: readonly string[], now: number) {
  if (teamIds.length < 2) return teamIds[0];
  return comingTeams(sql, now).find((id) => teamIds.includes(id)) ?? teamIds[0];
}

/** The league's number on each current roster, by person and team. Of two league players on one team,
 * the later confirmed link stands. "" where that one's rows on the team disagree. */
export function leagueNumbers(sql: Sql, personIds?: readonly string[]) {
  const links = new Map(
    sql
      .exec<{
        person_id: string;
        provider: string;
        league_ref: string;
        player_ref: string;
        confirmed_at: number;
      }>(
        `SELECT person_id, provider, league_ref, player_ref, confirmed_at FROM player_league_links
         WHERE conflict IS NULL AND (? IS NULL OR person_id IN (SELECT value FROM json_each(?)))`,
        personIds ? 1 : null,
        JSON.stringify(personIds ?? []),
      )
      .toArray()
      .map((row) => [
        JSON.stringify([row.provider, row.league_ref, row.player_ref]),
        row,
      ]),
  );
  const found = new Map<string, Map<string, string>>();
  if (!links.size) return found;
  const rows = currentRoster(sql)
    .flatMap((row) => {
      const link = links.get(
        JSON.stringify([row.provider, row.league_ref, row.player_ref]),
      );
      return link && NUMBER.test(row.roster_number) ? [{ ...row, link }] : [];
    })
    .sort(
      (a, b) =>
        a.link.confirmed_at - b.link.confirmed_at ||
        a.link.player_ref.localeCompare(b.link.player_ref),
    );
  const from = new Map<string, unknown>();
  for (const { link, team_id, roster_number } of rows) {
    const teams = found.get(link.person_id) ?? new Map<string, string>();
    const place = JSON.stringify([link.person_id, team_id]);
    const split =
      from.get(place) === link &&
      // 07 is 7 on another sheet; 0 and 00 are two sweaters.
      storedNumber(teams.get(team_id) ?? "") !== storedNumber(roster_number);
    from.set(place, link);
    found.set(link.person_id, teams.set(team_id, split ? "" : roster_number));
  }
  return found;
}

export type NumberOptions = {
  /** Off, a number is the person's own, and no team table is read. */
  teamOn?: boolean;
  /** The roles of this request, when the one person asked about is the actor. */
  roles?: readonly string[];
  now?: number;
};

/** The teams of each person: the league's roster, a role, or added by hand. */
function teamsOf(
  sql: Sql,
  personIds: string,
  league: ReadonlyMap<string, ReadonlyMap<string, string>>,
  roles?: readonly string[],
) {
  const teams = sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray();
  const byRole = sql
    .exec<{ team_id: string; role_id: string }>(
      "SELECT team_id, role_id FROM team_roles",
    )
    .toArray();
  // A person with two accounts holds the roles of both.
  const held = new Map<string, string[]>();
  for (const row of sql
    .exec<{ person_id: string; roles: string }>(
      "SELECT person_id, roles FROM profiles WHERE person_id IN (SELECT value FROM json_each(?))",
      personIds,
    )
    .toArray())
    held.set(row.person_id, [
      ...(held.get(row.person_id) ?? []),
      ...(JSON.parse(row.roles) as string[]),
    ]);
  const hand = new Set(
    sql
      .exec<{ team_id: string; person_id: string }>(
        "SELECT team_id, person_id FROM team_players WHERE person_id IN (SELECT value FROM json_each(?))",
        personIds,
      )
      .toArray()
      .map((row) => JSON.stringify([row.team_id, row.person_id])),
  );
  return (personId: string) => {
    const worn = new Set(roles ?? held.get(personId));
    return teams
      .map((team) => team.id)
      .filter(
        (id) =>
          league.get(personId)?.has(id) ||
          hand.has(JSON.stringify([id, personId])) ||
          byRole.some((row) => row.team_id === id && worn.has(row.role_id)),
      );
  };
}

/**
 * The jersey number of each person, "" where none is known: on a team, the league's and else their own.
 * Without a team, the one their teams agree on, else that of the next game's team. Without ids, everybody's.
 * A fixed number of statements however many are asked for.
 */
export function numbersOf(
  sql: Sql,
  personIds?: readonly string[],
  teamId?: string,
  { teamOn = true, roles, now }: NumberOptions = {},
): Map<string, string> {
  const own = new Map(
    sql
      .exec<{ id: string; number: string | null }>(
        "SELECT id, number FROM people WHERE ? IS NULL OR id IN (SELECT value FROM json_each(?))",
        personIds ? 1 : null,
        JSON.stringify(personIds ?? []),
      )
      .toArray()
      .map(({ id, number }) => [id, number ?? ""]),
  );
  if (!teamOn || !own.size) return own;
  return fromTeam(
    () => wornNumbers(sql, new Map(own), personIds, teamId, roles, now),
    own,
  );
}

/** `own` with the numbers the person's teams give over it. */
function wornNumbers(
  sql: Sql,
  own: Map<string, string>,
  personIds?: readonly string[],
  teamId?: string,
  roles?: readonly string[],
  now?: number,
) {
  const league = leagueNumbers(sql, personIds);
  if (teamId !== undefined) {
    for (const [id, teams] of league) {
      const worn = teams.get(teamId);
      if (worn && own.has(id)) own.set(id, worn);
    }
    return own;
  }
  const places = teamsOf(sql, JSON.stringify([...own.keys()]), league, roles);
  const at = now ?? Math.floor(Date.now() / 1000);
  // Read once, and only when somebody's teams disagree.
  let coming: string[] | undefined;
  for (const [id, typed] of own) {
    const worn = places(id).flatMap((team) => {
      const number = league.get(id)?.get(team) || typed;
      return number ? [{ team, number }] : [];
    });
    const first = worn[0];
    if (!first) continue;
    if (worn.every((w) => sameNumber(w.number, first.number)))
      own.set(id, first.number);
    else {
      coming ??= comingTeams(sql, at);
      const next = coming.find((team) => worn.some((w) => w.team === team));
      own.set(id, worn.find((w) => w.team === next)?.number ?? first.number);
    }
  }
  return own;
}

export const numberOf = (
  sql: Sql,
  personId: string,
  teamId?: string,
  options?: NumberOptions,
) => numbersOf(sql, [personId], teamId, options).get(personId) ?? "";

/** The same answer for people known by their Discord account, as a booking is. */
export function accountNumbers(
  sql: Sql,
  discordIds: readonly string[],
  options?: NumberOptions,
) {
  const accounts = sql
    .exec<{ discord_id: string; person_id: string }>(
      "SELECT discord_id, person_id FROM profiles WHERE discord_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(discordIds),
    )
    .toArray();
  const numbers = numbersOf(
    sql,
    accounts.map((row) => row.person_id),
    undefined,
    options,
  );
  return new Map(
    accounts.map((row) => [row.discord_id, numbers.get(row.person_id) ?? ""]),
  );
}

/** The names the league's records give each linked person: the current roster first, then the later confirmed link. */
function leagueSpellings(sql: Sql, only: 1 | null, ids: string) {
  const links = sql
    .exec<{
      person_id: string;
      provider: string;
      league_ref: string;
      player_ref: string;
      name: string;
    }>(
      `SELECT l.person_id, l.provider, l.league_ref, l.player_ref, p.name FROM player_league_links l
           JOIN league_players p ON p.provider = l.provider AND p.league_ref = l.league_ref AND p.player_ref = l.player_ref
           WHERE l.conflict IS NULL AND (? IS NULL OR l.person_id IN (SELECT value FROM json_each(?)))
           ORDER BY l.confirmed_at DESC, l.player_ref`,
      only,
      ids,
    )
    .toArray();
  if (!links.length) return links;
  const print = leaguePrint(sql);
  for (const row of links)
    row.name = print(
      row.provider,
      row.league_ref,
      row.player_ref,
      row.name,
    ).name;
  const current = new Set(
    currentRoster(sql).map((row) =>
      JSON.stringify([row.provider, row.league_ref, row.player_ref]),
    ),
  );
  const onRoster = (row: (typeof links)[number]) =>
    Number(
      current.has(
        JSON.stringify([row.provider, row.league_ref, row.player_ref]),
      ),
    );
  return links.sort((a, b) => onRoster(b) - onRoster(a));
}

/**
 * What each person is called by each source that knows them: typed, Discord, the league. The first of
 * them is their name, so the league's name stands only for someone with no account: a linked member
 * did not choose to show theirs. Any of them may be how a sheet spells them. Without ids, everybody's.
 * `discord: false` leaves out the names anyone can change on Discord at any moment.
 */
export function spellingsOf(
  sql: Sql,
  personIds?: readonly string[],
  {
    teamOn = true,
    discord = true,
  }: Pick<NumberOptions, "teamOn"> & { discord?: boolean } = {},
): Map<string, string[]> {
  // Nobody asked for is no statement: the capped lists ask for whoever they happen to show.
  if (personIds && !personIds.length) return new Map();
  const only = personIds ? 1 : null;
  const ids = JSON.stringify(personIds ?? []);
  const found = new Map(
    sql
      .exec<{ id: string; name: string }>(
        "SELECT id, name FROM people WHERE ? IS NULL OR id IN (SELECT value FROM json_each(?))",
        only,
        ids,
      )
      .toArray()
      .map(({ id, name }) => [id, [name.trim()].filter(Boolean)]),
  );
  if (!found.size) return found;
  const add = (id: string, name: string) => {
    const known = found.get(id);
    const spelled = name.trim();
    if (known && spelled && !known.includes(spelled)) known.push(spelled);
  };
  if (discord)
    for (const row of sql
      .exec<{ person_id: string; name: string }>(
        `SELECT a.person_id, m.name FROM profiles a JOIN members m ON m.id = a.discord_id
       WHERE ? IS NULL OR a.person_id IN (SELECT value FROM json_each(?))`,
        only,
        ids,
      )
      .toArray())
      add(row.person_id, row.name);
  if (teamOn)
    for (const row of fromTeam(() => leagueSpellings(sql, only, ids), []))
      add(row.person_id, row.name);
  return found;
}

/** The name of each person who exists. A fixed number of statements however many are asked for. */
export function namesOf(
  sql: Sql,
  personIds?: readonly string[],
  options?: Pick<NumberOptions, "teamOn">,
): Map<string, string> {
  return new Map(
    [...spellingsOf(sql, personIds, options)].map(([id, known]) => [
      id,
      known[0] ?? "Player",
    ]),
  );
}

export const nameOf = (sql: Sql, personId: string) =>
  namesOf(sql, [personId]).get(personId) ?? "Player";

/** The same answer by Discord account. An account with no person or no name is left out. */
export function accountNames(
  sql: Sql,
  discordIds: readonly string[],
  options?: Pick<NumberOptions, "teamOn">,
) {
  const accounts = sql
    .exec<{ discord_id: string; person_id: string }>(
      "SELECT discord_id, person_id FROM profiles WHERE discord_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(discordIds),
    )
    .toArray();
  const known = spellingsOf(
    sql,
    accounts.map((row) => row.person_id),
    options,
  );
  return new Map(
    accounts.flatMap((row) => {
      const name = known.get(row.person_id)?.[0];
      return name ? [[row.discord_id, name] as const] : [];
    }),
  );
}

/** A person's place on a team, and what gives it: the team's Discord role, the league's roster, or a hand. */
export type Place = {
  personId: string;
  teamId: string;
  discord: boolean;
  league: boolean;
  hand: boolean;
};

/** Which of its two sources has a person on a team, and which one is missing where the team has it. */
export function knownFrom(
  place: Pick<Place, "discord" | "league">,
  team: { role: boolean; roster: boolean },
): {
  discord: boolean;
  league: boolean;
  missing: "discord" | "league" | null;
} {
  const { discord, league } = place;
  return {
    discord,
    league,
    missing:
      team.roster && !league
        ? "league"
        : team.role && !discord
          ? "discord"
          : null,
  };
}

/**
 * Every place of the people or the team asked about, never a merged person's or on an archived team.
 * A role counts while the account is in the server; `actorRoles`, given with a request, stand instead
 * of the stored ones. A fixed number of statements.
 */
function readPlaces(
  sql: Sql,
  only: { personIds?: readonly string[]; teamId?: string },
  actorRoles?: readonly string[],
): Place[] {
  return fromTeam(() => {
    const asked = only.personIds ? JSON.stringify(only.personIds) : null;
    const teamId = only.teamId ?? null;
    const teams = new Set(
      sql
        .exec<{ id: string }>(
          "SELECT id FROM teams WHERE archived_at IS NULL AND (?1 IS NULL OR id = ?1)",
          teamId,
        )
        .toArray()
        .map((row) => row.id),
    );
    const live = new Set(
      sql
        .exec<{ id: string }>(
          "SELECT id FROM people WHERE merged_into IS NULL AND (?1 IS NULL OR id IN (SELECT value FROM json_each(?1)))",
          asked,
        )
        .toArray()
        .map((row) => row.id),
    );
    const found = new Map<string, Place>();
    const add = (
      personId: string,
      team: string,
      by: "discord" | "league" | "hand",
    ) => {
      if (!teams.has(team) || !live.has(personId)) return;
      const key = JSON.stringify([personId, team]);
      const place = found.get(key) ?? {
        personId,
        teamId: team,
        discord: false,
        league: false,
        hand: false,
      };
      place[by] = true;
      found.set(key, place);
    };
    const teamsOfRole = new Map<string, string[]>();
    for (const row of sql
      .exec<{ team_id: string; role_id: string }>(
        "SELECT team_id, role_id FROM team_roles",
      )
      .toArray())
      teamsOfRole.set(row.role_id, [
        ...(teamsOfRole.get(row.role_id) ?? []),
        row.team_id,
      ]);
    const held = actorRoles
      ? (only.personIds ?? []).map((person_id) => ({
          person_id,
          roles: JSON.stringify(actorRoles),
        }))
      : sql
          .exec<{ person_id: string; roles: string }>(
            `SELECT pr.person_id, pr.roles FROM profiles pr LEFT JOIN members m ON m.id = pr.discord_id
             WHERE m.gone_at IS NULL AND (?1 IS NULL OR pr.person_id IN (SELECT value FROM json_each(?1)))`,
            asked,
          )
          .toArray();
    for (const row of held)
      for (const role of JSON.parse(row.roles) as string[])
        for (const team of teamsOfRole.get(role) ?? [])
          add(row.person_id, team, "discord");
    for (const row of sql
      .exec<{ person_id: string; team_id: string }>(
        "SELECT person_id, team_id FROM team_players WHERE ?1 IS NULL OR person_id IN (SELECT value FROM json_each(?1))",
        asked,
      )
      .toArray())
      add(row.person_id, row.team_id, "hand");
    const links = new Map(
      sql
        .exec<{
          person_id: string;
          provider: string;
          league_ref: string;
          player_ref: string;
        }>(
          "SELECT person_id, provider, league_ref, player_ref FROM player_league_links WHERE conflict IS NULL AND (?1 IS NULL OR person_id IN (SELECT value FROM json_each(?1)))",
          asked,
        )
        .toArray()
        .map((row) => [
          JSON.stringify([row.provider, row.league_ref, row.player_ref]),
          row.person_id,
        ]),
    );
    for (const row of currentRoster(sql)) {
      const personId = links.get(
        JSON.stringify([row.provider, row.league_ref, row.player_ref]),
      );
      if (personId) add(personId, row.team_id, "league");
    }
    return [...found.values()];
  }, []);
}

/** The places of each person asked about; a person on no team has no entry. */
export function placesOf(sql: Sql, personIds: readonly string[]) {
  const byPerson = new Map<string, Place[]>();
  for (const place of readPlaces(sql, { personIds }))
    byPerson.set(place.personId, [
      ...(byPerson.get(place.personId) ?? []),
      place,
    ]);
  return byPerson;
}

/** Everybody on the team, with or without an account. */
export const placesOn = (sql: Sql, teamId: string) =>
  readPlaces(sql, { teamId });

export const onTeam = (sql: Sql, personId: string, teamId: string) =>
  readPlaces(sql, { personIds: [personId], teamId }).length > 0;

/** Who "No reply" counts: on the team, with an account in the server. */
export function canAnswer(sql: Sql, teamId: string): string[] {
  const present = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT pr.person_id FROM profiles pr LEFT JOIN members m ON m.id = pr.discord_id WHERE m.gone_at IS NULL",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return placesOn(sql, teamId)
    .map((place) => place.personId)
    .filter((id) => present.has(id));
}

/** Every right on a team: by the roles Discord gave with this request. */
export function mayActFor(
  sql: Sql,
  actor: { id: string; roles: readonly string[] },
  teamId: string,
) {
  const [profile] = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      actor.id,
    )
    .toArray();
  return (
    !!profile &&
    readPlaces(sql, { personIds: [profile.person_id], teamId }, actor.roles)
      .length > 0
  );
}

/** What a row's two signs say: the Discord name, the league that has them, and what is missing. */
export type KnownSigns = {
  discord: string | null;
  league: { name: string; number: string; mark?: string } | null;
  missing: "discord" | "league" | null;
};

export const leagueSign = (provider: string, number: string) => {
  const source = sourceOf(provider);
  return {
    name: source?.name ?? "League",
    number,
    ...(source?.mark && { mark: source.mark }),
  };
};

/** The signs of the members of one team. */
export function teamSigns(
  sql: Sql,
  personIds: readonly string[],
  teamId: string,
): Map<string, KnownSigns> {
  const ids = JSON.stringify(personIds);
  const accounts = new Map(
    sql
      .exec<{ person_id: string; name: string }>(
        `SELECT a.person_id, COALESCE(m.name, '') AS name FROM profiles a LEFT JOIN members m ON m.id = a.discord_id
         WHERE a.discord_id IS NOT NULL AND a.person_id IN (SELECT value FROM json_each(?))`,
        ids,
      )
      .toArray()
      .map((row) => [row.person_id, row.name]),
  );
  const roster = fromTeam(() => currentRoster(sql), []);
  const linked = new Map<string, ReturnType<typeof leagueSign>>();
  for (const link of sql
    .exec<{
      person_id: string;
      provider: string;
      league_ref: string;
      player_ref: string;
    }>(
      `SELECT person_id, provider, league_ref, player_ref FROM player_league_links
       WHERE conflict IS NULL AND person_id IN (SELECT value FROM json_each(?))
       ORDER BY confirmed_at`,
      ids,
    )
    .toArray()) {
    const rows = roster.filter(
      (row) =>
        row.provider === link.provider &&
        row.league_ref === link.league_ref &&
        row.player_ref === link.player_ref,
    );
    const here = rows.find((row) => row.team_id === teamId);
    // A link to this team's roster is not displaced by a later one elsewhere.
    if (!here && linked.has(link.person_id)) continue;
    linked.set(
      link.person_id,
      leagueSign(link.provider, (here ?? rows[0])?.roster_number ?? ""),
    );
  }
  const reads = {
    role: !!sql
      .exec("SELECT 1 FROM team_roles WHERE team_id = ? LIMIT 1", teamId)
      .toArray().length,
    roster: roster.some((row) => row.team_id === teamId),
  };
  return new Map(
    personIds.map((id) => {
      const discord = accounts.get(id) ?? null;
      const league = linked.get(id) ?? null;
      return [
        id,
        {
          discord,
          league,
          missing: knownFrom(
            { discord: discord !== null, league: !!league },
            reads,
          ).missing,
        },
      ];
    }),
  );
}
