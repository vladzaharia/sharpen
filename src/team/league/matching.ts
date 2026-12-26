import { type Candidate, suggest } from "../../core/links";
import { numbersOf, sameNumber, spellingsOf } from "../../people/facts";
import type { LeagueRoster } from "../ranks";
import { HIDDEN_PLAYER, hiddenReady, hiddenSql, leaguePrint } from "./hidden";

type Sql = Pick<SqlStorage, "exec">;

/**
 * Why a league player may be a person (design 6.2): `name` (a similar name), `number` (the same roster
 * number), `role` (holds one of the team's roles), `last-season` (the same league player was linked last season).
 */
export type Evidence = "name" | "number" | "role" | "last-season";

/**
 * Strong (design 11.6): the name agrees and so does the number or the role, or last season alone. A number
 * never decides (6.2), so a role and a number without the name are a suggestion only. Only a strong match is in Confirm N.
 */
export function isStrongMatch(evidence: readonly string[]): boolean {
  if (evidence.includes("last-season")) return true;
  return (
    evidence.includes("name") &&
    (evidence.includes("number") || evidence.includes("role"))
  );
}

/** The name agrees: the same name or a nickname with its formal name. An initial, a different suffix or anything fuzzier is a suggestion. */
export const NAME_EVIDENCE = 0.8;
/** A claim confirms at once from this similarity on (6.2). */
export const NAME_CLAIM = 0.6;
/** Below this, a name is not a candidate unless the role and the number both agree. */
const NAME_CANDIDATE = 0.5;
const ROLE_AND_NUMBER_NAME = 0.3;
/** A fuzzy score stays under NAME_EVIDENCE. */
const FUZZY_CAP = 0.79;
/** An initial with the same surname. */
const INITIAL_SCORE = 0.75;
/** Name-only matches of a name more than one person or league player has. */
const COMMON_CAP = 0.6;

/** A nickname and the formal name it is short for. Two nicknames of one name never match each other. */
const NICKNAMES: Record<string, string> = {
  mike: "michael",
  mikey: "michael",
  mick: "michael",
  alex: "alexander",
  al: "alexander",
  bob: "robert",
  bobby: "robert",
  rob: "robert",
  robbie: "robert",
  bill: "william",
  billy: "william",
  will: "william",
  liam: "william",
  jim: "james",
  jimmy: "james",
  jamie: "james",
  tom: "thomas",
  tommy: "thomas",
  dave: "david",
  dan: "daniel",
  danny: "daniel",
  chris: "christopher",
  matt: "matthew",
  nick: "nicholas",
  steve: "steven",
  joe: "joseph",
  joey: "joseph",
  tony: "anthony",
  ben: "benjamin",
  benny: "benjamin",
  sam: "samuel",
  jake: "jacob",
  kate: "katherine",
  katie: "katherine",
  kathy: "katherine",
  liz: "elizabeth",
  beth: "elizabeth",
  jen: "jennifer",
  jenny: "jennifer",
  andy: "andrew",
  drew: "andrew",
  greg: "gregory",
  jeff: "jeffrey",
  ken: "kenneth",
  larry: "lawrence",
  pat: "patrick",
  rick: "richard",
  rich: "richard",
  dick: "richard",
  ted: "edward",
  ed: "edward",
  eddie: "edward",
  tim: "timothy",
  zach: "zachary",
};
/** Spellings of one formal name. */
const SPELLINGS: Record<string, string> = { stephen: "steven" };
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

const LETTERS: Record<string, string> = {
  ł: "l",
  ø: "o",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  đ: "d",
  ð: "d",
  þ: "th",
};

type Parsed = { first: string; rest: string; suffix: string; text: string };

/** Lower case, no accents or punctuation; a generational suffix is kept apart, the first name as written. */
function parseName(name: string): Parsed {
  const all = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[łøßæœđðþ]/g, (c) => LETTERS[c] ?? c)
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const words = all.filter((word) => !SUFFIXES.has(word));
  const suffix = all.find((word) => SUFFIXES.has(word)) ?? "";
  return {
    first: words[0] ?? "",
    rest: words.slice(1).join(" "),
    suffix,
    text: words.join(" "),
  };
}

/** A name as one key: folded case, accents and punctuation, suffix kept. */
export function normalizeName(name: string): string {
  const parsed = parseName(name);
  return [parsed.text, parsed.suffix].filter(Boolean).join(" ");
}

/** The same first name, or a nickname with its own formal name (never two nicknames). */
function sameFirst(a: string, b: string) {
  const x = SPELLINGS[a] ?? a;
  const y = SPELLINGS[b] ?? b;
  if (x === y) return true;
  const formal = (nickname: string, other: string) =>
    NICKNAMES[nickname] === other && !(other in NICKNAMES);
  return formal(x, y) || formal(y, x);
}

function bigrams(text: string) {
  const compact = text.replace(/\s/g, "");
  const grams = new Map<string, number>();
  for (let at = 0; at < compact.length - 1; at++) {
    const gram = compact.slice(at, at + 2);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

/** 0 to 1: equal names (or a nickname and its formal name) 1, an initial and the same last name 0.75, a shared first-name start and the same last name 0.7, otherwise letter-pair overlap. */
export function nameScore(a: string, b: string): number {
  const key = `${a}\u0000${b}`;
  const known = scores.get(key);
  if (known !== undefined) return known;
  const score = scoreNames(a, b);
  if (scores.size >= 5000) scores.clear();
  scores.set(key, score);
  return score;
}
const scores = new Map<string, number>();

function scoreNames(a: string, b: string): number {
  const p = parseName(a);
  const q = parseName(b);
  const x = p.text;
  const y = q.text;
  if (!x || !y) return 0;
  const bothSuffixes = p.suffix && q.suffix;
  if (p.rest === q.rest && sameFirst(p.first, q.first)) {
    // Jr and Sr, or II, may be a father and a son: a suggestion only.
    if (bothSuffixes && p.suffix !== q.suffix) return 0.7;
    return 1;
  }
  const xs = x.split(" ");
  const ys = y.split(" ");
  const [xFirst = "", xLast = ""] = [xs[0], xs.at(-1)];
  const [yFirst = "", yLast = ""] = [ys[0], ys.at(-1)];
  if (xs.length > 1 && ys.length > 1 && xLast === yLast) {
    // An initial may be a relative who shares the surname: a suggestion, never evidence.
    if ((xFirst.length === 1 || yFirst.length === 1) && xFirst[0] === yFirst[0])
      return INITIAL_SCORE;
    const shared = Math.min(xFirst.length, yFirst.length);
    if (shared >= 3 && xFirst.slice(0, 3) === yFirst.slice(0, 3)) return 0.7;
  }
  const left = bigrams(x);
  const right = bigrams(y);
  let both = 0;
  let total = 0;
  for (const count of left.values()) total += count;
  for (const count of right.values()) total += count;
  for (const [gram, count] of left)
    both += Math.min(count, right.get(gram) ?? 0);
  return total
    ? Math.min(FUZZY_CAP, Math.round(((2 * both) / total) * 100) / 100)
    : 0;
}

export type Person = {
  id: string;
  /** `people.name`, then the Discord display name. */
  names: string[];
  number: string;
  /** Holds one of the roster team's roles. */
  role: boolean;
};
export type RosterPlayer = { name: string; number: string };
export type Scored = { confidence: number; evidence: Evidence[] };

/**
 * One person against one league roster row, or null when they are not a candidate. An equal number adds a
 * little and never decides; a name-only match of a common name is capped at 0.6.
 */
export function scoreCandidate(
  person: Person,
  player: RosterPlayer,
  common: boolean,
): Scored | null {
  const score = Math.max(
    0,
    ...person.names.map((n) => nameScore(n, player.name)),
  );
  const number = sameNumber(person.number, player.number);
  const candidate =
    score >= NAME_CANDIDATE ||
    (person.role && number && score >= ROLE_AND_NUMBER_NAME);
  if (!candidate) return null;
  const evidence: Evidence[] = [];
  if (score >= NAME_EVIDENCE) evidence.push("name");
  if (number) evidence.push("number");
  if (person.role) evidence.push("role");
  let confidence = Math.min(
    1,
    score + (number ? 0.05 : 0) + (person.role ? 0.1 : 0),
  );
  if (common && !person.role) confidence = Math.min(confidence, COMMON_CAP);
  return { confidence: Math.round(confidence * 100) / 100, evidence };
}

/** `provider:league:player`, the target of a player-league link. */
export const playerTarget = (
  provider: string,
  league: string,
  player: string,
) => `${provider}:${league}:${player}`;

const CURRENT_LINK =
  "l.conflict IS NULL AND l.confirmed_at = (SELECT MAX(m.confirmed_at) FROM available_league_links m WHERE m.team_id = l.team_id AND m.conflict IS NULL)";

export type CurrentLink = {
  team_id: string;
  provider: string;
  league_ref: string;
  season_ref: string;
  league_team_ref: string;
};
/** Each team's current league link: the latest confirmed season without a conflict. */
export function currentLinks(sql: Sql): CurrentLink[] {
  return sql
    .exec<CurrentLink>(
      `SELECT l.team_id, l.provider, l.league_ref, l.season_ref, l.league_team_ref FROM available_league_links l
       JOIN teams t ON t.id = l.team_id AND t.archived_at IS NULL
       WHERE ${CURRENT_LINK}
       ORDER BY t.name, l.team_id`,
    )
    .toArray();
}

export type RosterRow = {
  team_id: string;
  provider: string;
  league_ref: string;
  season_ref: string;
  league_team_ref: string;
  player_ref: string;
  roster_number: string;
  name: string;
  league_team: string | null;
};
/** The rows on the current league rosters of linked teams; a removal held for review still counts (6.2). */
export function currentRoster(sql: Sql, personId?: string): RosterRow[] {
  const hidden = hiddenSql(sql, "r.provider", "r.league_ref", "r.player_ref");
  return sql
    .exec<RosterRow>(
      `SELECT l.team_id, r.provider, r.league_ref, r.season_ref, r.league_team_ref, r.player_ref,
              CASE WHEN ${hidden} THEN '' ELSE r.roster_number END AS roster_number,
              CASE WHEN ${hidden} THEN '${HIDDEN_PLAYER}' ELSE COALESCE(p.name, '') END AS name, lt.name AS league_team
       FROM available_league_links l
       JOIN teams t ON t.id = l.team_id AND t.archived_at IS NULL
       JOIN league_roster r ON r.provider = l.provider AND r.league_ref = l.league_ref AND r.season_ref = l.season_ref AND r.league_team_ref = l.league_team_ref AND r.removed_at IS NULL
       ${personId === undefined ? "" : "JOIN player_league_links pl ON pl.provider = r.provider AND pl.league_ref = r.league_ref AND pl.player_ref = r.player_ref AND pl.conflict IS NULL AND pl.person_id = ?"}
       LEFT JOIN league_players p ON p.provider = r.provider AND p.league_ref = r.league_ref AND p.player_ref = r.player_ref
       LEFT JOIN league_teams lt ON lt.provider = r.provider AND lt.league_ref = r.league_ref AND lt.season_ref = r.season_ref AND lt.league_team_ref = r.league_team_ref
       WHERE ${CURRENT_LINK}
       ORDER BY t.name, r.roster_number, r.player_ref`,
      ...(personId === undefined ? [] : [personId]),
    )
    .toArray();
}

/**
 * A roster row's number where a Captain or a manager picks a league player to link, a hidden one's too: it is how they
 * tell which "Player" it is. Used by those lists and nowhere else.
 */
export function numbersToPick(sql: Sql) {
  if (!hiddenReady(sql)) return (row: RosterRow) => row.roster_number;
  const key = (row: Omit<RosterRow, "team_id" | "name" | "league_team">) =>
    JSON.stringify([
      row.provider,
      row.league_ref,
      row.season_ref,
      row.league_team_ref,
      row.player_ref,
    ]);
  const hidden = new Map(
    sql
      .exec<Omit<RosterRow, "team_id" | "name" | "league_team">>(
        `SELECT r.provider, r.league_ref, r.season_ref, r.league_team_ref, r.player_ref, r.roster_number
         FROM hidden_league_players h JOIN league_roster r ON r.provider = h.provider AND r.league_ref = h.league_ref AND r.player_ref = h.player_ref`,
      )
      .toArray()
      .map((row) => [key(row), row.roster_number]),
  );
  return (row: RosterRow) => row.roster_number || (hidden.get(key(row)) ?? "");
}

/** Whether the person's confirmed league player is on the team's current league roster (design 6.4, D17). */
export function leagueRoster(sql: Sql): LeagueRoster {
  return (personId, teamId) =>
    sql
      .exec(
        `SELECT 1 FROM player_league_links pl
         JOIN teams t ON t.id = ? AND t.archived_at IS NULL
         JOIN available_league_links l ON l.team_id = t.id AND l.provider = pl.provider AND l.league_ref = pl.league_ref AND l.conflict IS NULL
           AND l.confirmed_at = (SELECT MAX(m.confirmed_at) FROM available_league_links m WHERE m.team_id = l.team_id AND m.conflict IS NULL)
         JOIN league_roster r ON r.provider = l.provider AND r.league_ref = l.league_ref AND r.season_ref = l.season_ref AND r.league_team_ref = l.league_team_ref AND r.player_ref = pl.player_ref AND r.removed_at IS NULL
         WHERE pl.person_id = ? AND pl.conflict IS NULL LIMIT 1`,
        teamId,
        personId,
      )
      .toArray().length > 0;
}

export type Membership = {
  personId: string;
  /** Holds one of the team's roles: access, the channel, Who's in, rank. */
  discord: boolean;
  /** The linked league player is on the team's current league roster: eligibility, rosters, statistics. */
  league: boolean;
  /** A manually added roster entry, including after account linking. */
  manual: boolean;
};

/** Every player of a team with the three flags of design 6.4. `people.team_id` is never used. */
export function teamMembership(sql: Sql, teamId: string): Membership[] {
  const roles = sql
    .exec<{ role_id: string }>(
      "SELECT role_id FROM team_roles WHERE team_id = ?",
      teamId,
    )
    .toArray()
    .map((row) => row.role_id);
  const byId = new Map<string, Membership>();
  const entry = (personId: string) => {
    let found = byId.get(personId);
    if (!found) {
      found = { personId, discord: false, league: false, manual: false };
      byId.set(personId, found);
    }
    return found;
  };
  if (roles.length)
    for (const row of sql
      .exec<{ person_id: string; roles: string }>(
        "SELECT profiles.person_id, profiles.roles FROM profiles JOIN people ON people.id = profiles.person_id WHERE people.merged_into IS NULL",
      )
      .toArray())
      if ((JSON.parse(row.roles) as string[]).some((r) => roles.includes(r)))
        entry(row.person_id).discord = true;
  const onRoster = leagueRoster(sql);
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT DISTINCT pl.person_id FROM player_league_links pl JOIN people ON people.id = pl.person_id WHERE people.merged_into IS NULL",
    )
    .toArray())
    if (onRoster(row.person_id, teamId)) entry(row.person_id).league = true;
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT team_players.person_id FROM team_players JOIN people ON people.id = team_players.person_id WHERE team_players.team_id = ? AND people.merged_into IS NULL",
      teamId,
    )
    .toArray())
    entry(row.person_id).manual = true;
  return [...byId.values()];
}

type Pool = {
  id: string;
  name: string;
  number: string;
  member: string | null;
  roles: string | null;
};

/**
 * Matching for every unlinked row of the current league rosters (6.2): each person's open suggestions are
 * replaced by the candidates found now, claims kept. Nothing is confirmed. Returns the suggestions that are
 * new, for the Is this you? DM.
 */
export function refreshPlayerSuggestions(sql: Sql): {
  personId: string;
  targetRef: string;
  confidence: number;
  evidence: string[];
}[] {
  // A league sheet can introduce a substitute before the roster does. It supplies a name for matching, never roster membership.
  const sheetPlayers = sql
    .exec<
      Pick<
        RosterRow,
        | "team_id"
        | "provider"
        | "league_ref"
        | "player_ref"
        | "roster_number"
        | "name"
      >
    >(
      `
    SELECT DISTINCT l.team_id, l.provider, l.league_ref, s.player_ref, '' AS roster_number, p.name
    FROM available_league_links l JOIN teams t ON t.id = l.team_id AND t.archived_at IS NULL
    JOIN games g ON g.team_id = l.team_id AND g.provider = l.provider AND g.league_ref = l.league_ref AND g.season_ref = l.season_ref AND g.archived_at IS NULL
    JOIN game_player_stats s ON s.provider = g.provider AND s.league_ref = g.league_ref AND s.game_ref = g.game_ref AND s.league_team_ref = l.league_team_ref AND s.source = 'league'
    JOIN league_players p ON p.provider = s.provider AND p.league_ref = s.league_ref AND p.player_ref = s.player_ref
    WHERE ${CURRENT_LINK}
  `,
    )
    .toArray();
  const print = leaguePrint(sql);
  const roster = [
    ...currentRoster(sql),
    ...sheetPlayers.map((row) => ({
      ...row,
      name: print(row.provider, row.league_ref, row.player_ref, row.name).name,
    })),
  ];
  const ignored = new Set(
    sql
      .exec<{ subject: string }>(
        "SELECT subject FROM review_flags WHERE flag = 'ignore'",
      )
      .toArray()
      .map((row) => row.subject),
  );
  const linkedPlayers = new Set(
    sql
      .exec<{ ref: string }>(
        "SELECT provider || ':' || league_ref || ':' || player_ref AS ref FROM player_league_links",
      )
      .toArray()
      .map((row) => row.ref),
  );
  // A person linked in a league is a candidate for no other player of it.
  const linkedIn = new Set(
    sql
      .exec<{ key: string }>(
        "SELECT person_id || ':' || provider || ':' || league_ref AS key FROM player_league_links",
      )
      .toArray()
      .map((row) => row.key),
  );
  // A sheet prints the number a person wears with that team, not the one they typed.
  const worn = new Map<string, Map<string, string>>();
  const wornWith = (teamId: string) => {
    let numbers = worn.get(teamId);
    if (!numbers) {
      numbers = numbersOf(sql, undefined, teamId);
      worn.set(teamId, numbers);
    }
    return numbers;
  };
  const spelled = spellingsOf(sql);
  const pool = sql
    .exec<Pool>(
      `SELECT people.id, people.number, profiles.roles
       FROM people LEFT JOIN profiles ON profiles.person_id = people.id
       WHERE people.merged_into IS NULL`,
    )
    .toArray()
    .filter((person) => !ignored.has(`person:${person.id}`));
  const teamRoles = new Map<string, string[]>();
  for (const row of sql
    .exec<{ team_id: string; role_id: string }>(
      "SELECT team_id, role_id FROM team_roles",
    )
    .toArray())
    teamRoles.set(row.team_id, [
      ...(teamRoles.get(row.team_id) ?? []),
      row.role_id,
    ]);
  const heldRoles = new Map(
    pool.map((person) => [
      person.id,
      person.roles ? (JSON.parse(person.roles) as string[]) : [],
    ]),
  );
  // A name more than one person, or more than one league player, carries.
  const peopleNamed = new Map<string, number>();
  const playersNamed = new Map<string, number>();
  const count = (counts: Map<string, number>, name: string) => {
    const key = normalizeName(name);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const person of pool)
    count(peopleNamed, spelled.get(person.id)?.[0] ?? "");
  const seenPlayers = new Set<string>();
  for (const row of roster) {
    const key = `${row.provider}:${row.league_ref}:${row.player_ref}`;
    if (seenPlayers.has(key)) continue;
    seenPlayers.add(key);
    count(playersNamed, row.name);
  }
  const found = new Map<string, Candidate[]>();
  for (const row of roster) {
    const target = playerTarget(row.provider, row.league_ref, row.player_ref);
    if (linkedPlayers.has(target) || ignored.has(`league:${target}`)) continue;
    const roles = teamRoles.get(row.team_id) ?? [];
    const named = normalizeName(row.name);
    const common =
      (peopleNamed.get(named) ?? 0) > 1 || (playersNamed.get(named) ?? 0) > 1;
    for (const person of pool) {
      if (linkedIn.has(`${person.id}:${row.provider}:${row.league_ref}`))
        continue;
      const scored = scoreCandidate(
        {
          id: person.id,
          names: spelled.get(person.id) ?? [],
          number: wornWith(row.team_id).get(person.id) ?? person.number,
          role: (heldRoles.get(person.id) ?? []).some((r) => roles.includes(r)),
        },
        { name: row.name, number: row.roster_number },
        common,
      );
      if (!scored) continue;
      const list = found.get(person.id) ?? [];
      // The same league player on two linked teams counts once, with the better reasons.
      const twin = list.find((c) => c.targetRef === target);
      if (twin && twin.confidence >= scored.confidence) continue;
      found.set(person.id, [
        ...list.filter((c) => c.targetRef !== target),
        { targetRef: target, ...scored },
      ]);
    }
  }
  const before = new Map<string, string[]>();
  const claims = new Map<string, Candidate[]>();
  for (const row of sql
    .exec<{
      subject_id: string;
      target_ref: string;
      source: string;
      confidence: number;
      evidence: string;
      dismissed_at: number | null;
    }>(
      "SELECT subject_id, target_ref, source, confidence, evidence, dismissed_at FROM link_suggestions WHERE kind = 'player-league'",
    )
    .toArray()) {
    before.set(row.subject_id, [
      ...(before.get(row.subject_id) ?? []),
      row.target_ref,
    ]);
    if (row.source === "claim" && row.dismissed_at === null)
      claims.set(row.subject_id, [
        ...(claims.get(row.subject_id) ?? []),
        {
          targetRef: row.target_ref,
          confidence: row.confidence,
          evidence: JSON.parse(row.evidence) as string[],
          source: "claim",
        },
      ]);
  }
  const added: {
    personId: string;
    targetRef: string;
    confidence: number;
    evidence: string[];
  }[] = [];
  const live = new Set(pool.map((person) => person.id));
  for (const personId of new Set([...found.keys(), ...before.keys()])) {
    if (!live.has(personId)) continue;
    const fresh = found.get(personId) ?? [];
    const kept = (claims.get(personId) ?? []).filter(
      (claim) => !fresh.some((c) => c.targetRef === claim.targetRef),
    );
    const had = new Set(before.get(personId));
    suggest(sql, "player-league", personId, [...fresh, ...kept]);
    for (const candidate of fresh)
      if (!had.has(candidate.targetRef))
        added.push({
          personId,
          targetRef: candidate.targetRef,
          confidence: candidate.confidence,
          evidence: candidate.evidence,
        });
  }
  return added;
}
