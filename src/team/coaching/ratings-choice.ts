/**
 * The server's own layer of the choice of plays, topics and drills, from counted votes alone. It only orders what the
 * rules allow, by one place at most, and it never adds, hides or grades anything.
 */

/** A kind is looked at from this many votes by this many people. */
export const CHOICE_VOTES = 30;
export const CHOICE_PEOPLE = 10;
/** An item may move from this many people on. */
export const ITEM_PEOPLE = 8;
/** Both tests act only under this chance. The items of a kind share it: each has a part of it to move by. */
export const CHANCE = 0.05;
/** The test after it acts needs this many new votes, and an item it takes back rests this long. */
export const GUARD_VOTES = 20;
export const REST_DAYS = 60;

export type Direction = -1 | 1;
export type Vote = { person: string; item: string; up: boolean; at: number };
export type Choice = {
  item: string;
  dir: Direction | 0;
  since: number;
  rest: number;
};

/** One vote for a person and an item: the newest. */
function newest(votes: readonly Vote[]): Vote[] {
  const found = new Map<string, Vote>();
  for (const vote of votes) {
    const key = JSON.stringify([vote.person, vote.item]);
    if ((found.get(key)?.at ?? -Infinity) <= vote.at) found.set(key, vote);
  }
  return [...found.values()];
}

/** The exact chance of at most `k` of `n` at `p`. */
function atMost(k: number, n: number, p: number): number {
  let sum = 0;
  let ways = 1;
  for (let i = 0; i <= k; i++) {
    sum += ways * p ** i * (1 - p) ** (n - i);
    ways = (ways * (n - i)) / (i + 1);
  }
  return sum;
}

const ups = (votes: readonly Vote[]) => votes.filter((vote) => vote.up).length;

/** Whether `up` of `n` is this far off `mean`, or further in that direction, only by a chance under `limit`: which way. */
export function unlikely(
  up: number,
  n: number,
  mean: number,
  limit = CHANCE,
): Direction | undefined {
  const share = up / n;
  if (share === mean) return;
  const chance =
    share < mean ? atMost(up, n, mean) : atMost(n - up, n, 1 - mean);
  return chance < limit ? (share < mean ? -1 : 1) : undefined;
}

/** One item against the mean of the kind's other items. */
function against(votes: readonly Vote[], item: string) {
  const own = votes.filter((vote) => vote.item === item);
  const others = votes.filter((vote) => vote.item !== item);
  if (!own.length || !others.length) return;
  return {
    n: own.length,
    up: ups(own),
    share: ups(own) / own.length,
    mean: ups(others) / others.length,
  };
}

/** The items of one kind that move now, and which way. */
export function judge(all: readonly Vote[]): Record<string, Direction> {
  const votes = newest(all);
  const people = new Set(votes.map((vote) => vote.person));
  if (votes.length < CHOICE_VOTES || people.size < CHOICE_PEOPLE) return {};
  const tried = [...new Set(votes.map((vote) => vote.item))].flatMap((item) => {
    const at = against(votes, item);
    return at && at.n >= ITEM_PEOPLE ? [{ item, ...at }] : [];
  });
  // Many items would else move one by chance.
  const limit = CHANCE / tried.length;
  const found: Record<string, Direction> = {};
  for (const { item, up, n, mean } of tried) {
    const way = unlikely(up, n, mean, limit);
    if (way) found[item] = way;
  }
  return foretells(votes, Object.keys(found), limit) ? found : {};
}

/**
 * The test before it acts. One person is left out, and the others' votes alone say which items would move; on those
 * the left-out person's votes are predicted by the item's share and by the mean of the other items. The share must do
 * better for more people than not, by a one-sided sign test. An item chosen with their votes would foretell them.
 */
function foretells(
  votes: readonly Vote[],
  moving: readonly string[],
  limit: number,
) {
  if (!moving.length) return false;
  let wins = 0;
  let losses = 0;
  for (const person of new Set(votes.map((vote) => vote.person))) {
    const rest = votes.filter((vote) => vote.person !== person);
    let byShare = 0;
    let byMean = 0;
    for (const vote of votes) {
      if (vote.person !== person || !moving.includes(vote.item)) continue;
      const at = against(rest, vote.item);
      if (!at || !unlikely(at.up, at.n, at.mean, limit)) continue;
      byShare += (Number(vote.up) - at.share) ** 2;
      byMean += (Number(vote.up) - at.mean) ** 2;
    }
    if (byShare < byMean - 1e-9) wins++;
    else if (byShare > byMean + 1e-9) losses++;
  }
  return atMost(losses, wins + losses, 0.5) < CHANCE;
}

const share = (votes: readonly Vote[]) => ups(votes) / votes.length;

/** What one kind's choice is after today's run. `now` and every time are seconds. */
export function choose(
  all: readonly Vote[],
  before: readonly Choice[],
  now: number,
): Choice[] {
  const votes = newest(all).sort((a, b) => a.at - b.at);
  const found = new Map<string, Choice>();
  const held = new Map<string, Choice>();
  for (const choice of before) {
    if (choice.rest > now) found.set(choice.item, choice);
    if (!choice.dir) continue;
    // The test after it acts.
    const after = votes.filter((vote) => vote.at > choice.since);
    const then = votes
      .filter((vote) => vote.at <= choice.since)
      .slice(-after.length);
    if (
      after.length >= GUARD_VOTES &&
      then.length &&
      share(after) < share(then)
    )
      found.set(choice.item, {
        item: choice.item,
        dir: 0,
        since: now,
        rest: now + REST_DAYS * 86_400,
      });
    else held.set(choice.item, choice);
  }
  for (const [item, dir] of Object.entries(judge(votes))) {
    if (found.has(item)) continue;
    const was = held.get(item);
    found.set(item, {
      item,
      dir,
      since: was?.dir === dir ? was.since : now,
      rest: 0,
    });
  }
  return [...found.values()];
}

/** Each item at most one place from where the list had it: up past what is not, or down behind what is not. */
export function moved<T>(
  list: readonly T[],
  keyOf: (entry: T) => string | undefined,
  order: Partial<Record<string, Direction>> | undefined,
  /** What the viewer's own ratings placed: nothing passes it. */
  own: (entry: T) => boolean = () => false,
): T[] {
  const out = [...list];
  if (!order) return out;
  const way = (entry: T) => order[keyOf(entry) ?? ""] ?? 0;
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i]!;
    const b = out[i + 1]!;
    if (own(a) || own(b)) continue;
    if ((way(a) < 0 && way(b) >= 0) || (way(b) > 0 && way(a) <= 0)) {
      out[i] = b;
      out[i + 1] = a;
      i++;
    }
  }
  return out;
}

type Sql = Pick<SqlStorage, "exec">;

/** Thumbs up and "Not useful" alone. A left-out player's votes are not counted. */
const VOTES = {
  drill: `SELECT person_id AS person, json_extract(subject,'$.drill') AS item, verdict='up' AS up, at
    FROM hone_ratings WHERE kind='step' AND (verdict='up' OR reason='notUseful')`,
  topic: `SELECT person_id AS person,
      json_extract(subject, CASE kind WHEN 'review' THEN '$.topic' ELSE '$.metric' END) AS item,
      verdict='up' AS up, at
    FROM hone_ratings WHERE kind IN ('play','review','habit') AND (verdict='up' OR reason='notUseful')
      AND item NOT IN ('all','film')`,
};
export const KINDS = ["drill", "topic"] as const;

export function chooseRatings(sql: Sql, now: number) {
  for (const kind of KINDS) {
    const votes = sql
      .exec<{ person: string; item: string; up: number; at: number }>(
        `${VOTES[kind]} AND person_id NOT IN (SELECT person_id FROM lineup_excluded)`,
      )
      .toArray()
      .map((vote) => ({ ...vote, up: !!vote.up }));
    const before = sql
      .exec<Choice>(
        "SELECT item,dir,since,rest FROM hone_ratings_choice WHERE kind=?",
        kind,
      )
      .toArray();
    const after = choose(votes, before, now);
    sql.exec("DELETE FROM hone_ratings_choice WHERE kind=?", kind);
    for (const { item, dir, since, rest } of after)
      sql.exec(
        "INSERT INTO hone_ratings_choice(kind,item,dir,since,rest) VALUES(?,?,?,?,?)",
        kind,
        item,
        dir,
        since,
        rest,
      );
  }
}

/** What the server's choice moves, or nothing. */
export function serverOrder(sql: Sql) {
  const rows = sql
    .exec<{ kind: string; item: string; dir: Direction }>(
      "SELECT kind,item,dir FROM hone_ratings_choice WHERE dir<>0",
    )
    .toArray();
  if (!rows.length) return undefined;
  const of = (kind: (typeof KINDS)[number]) =>
    Object.fromEntries(
      rows.filter((row) => row.kind === kind).map((row) => [row.item, row.dir]),
    );
  return { drills: of("drill"), topics: of("topic") };
}
