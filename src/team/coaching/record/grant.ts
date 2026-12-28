import { namesOf } from "../../../people/facts";
import { teamMemberIds } from "../../whos-in";
import { hiddenIn, type Mark, marked } from "../forgotten";
import { teamSheets } from "../game-jerseys";
import { assignedNumbers } from "../identity";
import { printColor, printNumber, validColor } from "../replay-print";
import { replayLocation, wholeReplay } from "../replays";
import { scoutSide } from "../scout-side";
import type { CoachingActor } from "../view";
import { withheldFrom } from "./bodies";
import { type Carried, carry, him, type NumberRow } from "./carry";
import type { Told } from "./feet";
import { type Head, type PathRow, RATE, type Shift } from "./form";
import type { GameRecord, Spot } from "./judge";
import { madeIn } from "./making";
import { filmOf, numbersAsStored, numbersOf, tapsOf, UNKNOWN } from "./numbers";

type Sql = Pick<SqlStorage, "exec">;
type Viewer = Pick<
  CoachingActor,
  "admin" | "review" | "teamId" | "guildId" | "staff" | "personId" | "now"
>;
/** Without a number: everybody in this color. */
type Sweater = { number: number | null; color: number };
/** Whose figures. Sealed: a path is not one person, so nobody reads it by itself. `figuresOf` asks it. */
export type Figures = { readonly sealed: never };
const seal = (some: Sweater[]) => some as unknown as Figures;
const open = (some: Figures) => some as unknown as Sweater[];

/** What one viewer gets of one film. */
export type RecordGrant = {
  /** The folder of the reading that stands, and its word where it is a later one. */
  prefix: string;
  made?: string;
  seconds: number;
  /** The numbers the page may show, each on its stretch of a path. Nothing: not written yet. */
  numbers: NumberRow[] | undefined;
  /** The sweaters nobody is told of in this film: forgotten, or left out by now. */
  marks: Mark[];
  /** Against another team. Otherwise everybody in the film is one of ours. */
  game: boolean;
  /** The sweaters of our own, the same for every viewer. */
  ours: Figures;
  figures: Figures;
  /** The viewer's own sweater, apart from what they may see: a player's `figures`, for anybody. */
  own: Figures;
  /** The heat map, the skate line and the time by zone. */
  today: "all" | Figures;
  /**
   * A player: the lines of everybody on our side are theirs to see, and nothing counted on them. That takes Hone+, without
   * which no film is granted at all (`replayLocation`).
   */
  mates?: true;
  /** The viewer's own answers to "Is this you?" as they count, by shift. Nobody else's are ever in here. */
  taps?: { me: number[]; not: number[] };
};

/** Both teams' colors in a game as staff set them. */
const colorsSet = (sql: Sql, job: string) =>
  sql
    .exec<{ own: number | null; other: number | null }>(
      `SELECT CASE j.our_side WHEN 'home' THEN d.home_color WHEN 'away' THEN d.away_color END own,
          CASE j.our_side WHEN 'home' THEN d.away_color WHEN 'away' THEN d.home_color END other
        FROM hone_jobs j JOIN hone_studies d ON d.team_id=j.team_id AND d.source='game-'||j.id WHERE j.id=?`,
      job,
    )
    .toArray()[0];

/** What we wear in a game by the word of staff alone. */
export function ownColorSet(sql: Sql, job: string) {
  const set = colorsSet(sql, job);
  return set && validColor(set.own) && set.own !== set.other
    ? set.own
    : undefined;
}

/**
 * The codes of our side and of theirs as a game's own film tells them, by its numbers and both teams' official sheets.
 * Worked out each time, so a sheet that comes later or is corrected counts at once. Nothing while it is open.
 */
function filmSides(sql: Sql, job: string) {
  const [game] = sql
    .exec<{ team: string; game: string }>(
      "SELECT team_id team,game_id game FROM hone_jobs WHERE id=? AND game_id IS NOT NULL",
      job,
    )
    .toArray();
  if (!game) return;
  const rows = [
    ...sql
      .exec(
        "SELECT path,number,color,reads,sure,first,last FROM hone_paths WHERE team_id=? AND film=?",
        game.team,
        `game-${job}`,
      )
      .raw<NumberRow>(),
  ];
  // The two colors most numbers were read in are the two teams'.
  const read = new Map<number, Set<number>>();
  for (const [, number, color] of rows)
    if (number !== null && color !== null)
      read.set(color, (read.get(color) ?? new Set()).add(number));
  const [a = null, b = null] = [...read.keys()].sort(
    (x, y) => (read.get(y)?.size ?? 0) - (read.get(x)?.size ?? 0),
  );
  if (a === null || b === null) return;
  const sides = { a, b };
  const sheets = teamSheets(sql, game.team, game.game);
  const side = scoutSide(rows, sides, ...sheets);
  const color = side && sides[side];
  if (!color) return;
  // Their color read as two leaves ours out of the two most read: what is chosen has to hold numbers only we dressed.
  const [ours, theirs] = sheets.map((s) => [...s.skaters, ...s.goalies]);
  const alone = [...(read.get(color) ?? [])].filter(
    (n) => ours?.includes(n) && !theirs?.includes(n),
  );
  if (alone.length < 3) return;
  return { ours: color, theirs: side === "a" ? b : a };
}

/** Whether a game's film is sure of another color for us than staff's word allows. Staff's stays. */
export function colorDisputed(sql: Sql, job: string) {
  const set = colorsSet(sql, job);
  const film = set && filmSides(sql, job);
  if (!set || !film) return false;
  if (!validColor(set.own)) return film.ours === set.other;
  // A side without a color's name may well be the one staff named.
  return validColor(film.ours)
    ? film.ours !== set.own
    : film.theirs === set.own;
}

/**
 * The code of our side in a game's record: the color we wear, or the neutral one of our side where its cloth has no
 * color's name and the numbers and the sheets settle which side is ours.
 */
export function ownColor(sql: Sql, job: string) {
  const film = filmSides(sql, job);
  return film && !validColor(film.ours) && !colorDisputed(sql, job)
    ? film.ours
    : ownColorNamed(sql, job);
}

/**
 * The color we wear in a game: as staff set it, else as the film and the sheets tell it, else the one color read on our
 * side and never on theirs.
 */
export function ownColorNamed(sql: Sql, job: string) {
  const set = colorsSet(sql, job);
  if (set && validColor(set.own)) return ownColorSet(sql, job);
  const film = filmSides(sql, job);
  if (film && validColor(film.ours) && film.ours !== set?.other)
    return film.ours;
  const read = sql
    .exec<{ ours: number; color: number | null }>(
      `SELECT DISTINCT r.side=j.our_side ours,
          CASE WHEN json_valid(r.jersey_points) THEN json_extract(r.jersey_points,'$.color') END color
        FROM hone_jobs j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
        WHERE j.id=? AND j.our_side IS NOT NULL AND r.side IN ('home','away')`,
      job,
    )
    .toArray()
    .filter((r) => validColor(r.color));
  const ours = read.filter((r) => r.ours);
  const [one] = ours;
  return one?.color &&
    ours.length === 1 &&
    one.color !== set?.other &&
    one.color !== film?.theirs &&
    !read.some((r) => !r.ours && r.color === one.color)
    ? one.color
    : undefined;
}

const kindOf = (sql: Sql, id: string) =>
  sql
    .exec<{ kind: string }>(
      "SELECT kind FROM hone_jobs WHERE id=?",
      id.slice(5),
    )
    .toArray()[0]?.kind;

/** Whether a film is a game against another team. */
export function isGame(sql: Sql, id: string) {
  if (!id.startsWith("game-")) return false;
  const kind = kindOf(sql, id);
  return kind !== "scrimmage" && kind !== "practice";
}
export const isPractice = (sql: Sql, id: string) =>
  kindOf(sql, id) === "practice";

/** A game of `g` against a named team that is not one of the server's. */
export const outsideOpponent =
  "trim(g.opponent)<>'' AND g.opponent_team_id IS NULL";

/** Whether another team is named that is not one of the server's, and staff did not say both sides are ours. */
const strangers = (sql: Sql, id: string) =>
  sql
    .exec(
      `SELECT 1 FROM hone_jobs j JOIN games g ON g.id=j.game_id
        WHERE j.id=? AND ${outsideOpponent} AND NOT EXISTS (
          SELECT 1 FROM hone_studies d WHERE d.team_id=j.team_id AND d.source='game-'||j.id
            AND d.home_color=0 AND d.away_color=0)`,
      id.slice(5),
    )
    .toArray().length > 0;

/** Whom a film is counted for: our color against another team, both sides where both are ours. Nothing: not known. */
export type CountedFor = number | "both" | undefined;
export const countedFor = (sql: Sql, id: string): CountedFor =>
  isGame(sql, id) || strangers(sql, id) ? ownColor(sql, id.slice(5)) : "both";

/**
 * Whose figures: staff see the whole team's, a player their own. Every sweater has the color noted for this recording:
 * by its number alone it could be somebody else's. In a game only our color is in here, for staff as well, and nothing
 * while it is not known: nothing is counted about one opponent. Where the team plays itself both colors are, but only
 * the numbers of its own people.
 */
function figures(sql: Sql, a: Viewer, id: string): Sweater[] {
  if (a.staff && isGame(sql, id)) {
    const color = ownColor(sql, id.slice(5));
    return color === undefined ? [] : [{ number: null, color }];
  }
  return wornIn(
    sql,
    a.teamId,
    id,
    a.staff ? teamMemberIds(sql, a.teamId) : [a.personId ?? null],
  ).map(({ number, color }) => ({ number, color }));
}

/** The sweaters these people wear in a film, each with who: in a game, in our color alone. */
export function wornIn(
  sql: Sql,
  teamId: string,
  id: string,
  people: (string | null)[],
): { person_id: string; number: number; color: number }[] {
  const job = id.startsWith("game-") ? id.slice(5) : undefined;
  const who = JSON.stringify(people);
  if (job && isGame(sql, id)) {
    const color = ownColor(sql, job);
    if (color === undefined) return [];
    return sql
      .exec<{ person_id: string; number: number }>(
        `SELECT v.person_id,v.number FROM (${assignedNumbers()}) v
          WHERE v.job=? AND v.person_id IN (SELECT value FROM json_each(?))`,
        job,
        who,
      )
      .toArray()
      .map((v) => ({
        person_id: v.person_id,
        number: printNumber(v.number),
        color,
      }));
  }
  if (!job)
    return sql
      .exec<{ person_id: string; number: number; color: number }>(
        `SELECT f.person_id,f.number,c.color FROM confirmed_scrimmage_film f
          JOIN hone_scrimmage_colors c USING(team_id,local_date,number)
          WHERE f.team_id=? AND f.local_date=? AND f.person_id IN (SELECT value FROM json_each(?))`,
        teamId,
        id.slice(10),
        who,
      )
      .toArray()
      .filter((s) => validColor(s.color));
  // Two who wear the same at one session: nobody can tell them apart. A sweater somebody had and gave up opens again only
  // for them (`claimIceJersey`), because its figures were made for them.
  return sql
    .exec<{ person_id: string; number: number }>(
      `SELECT v.person_id,v.number FROM (${assignedNumbers()}) v JOIN hone_jobs j ON j.id=v.job
        WHERE v.job=? AND v.person_id IN (SELECT value FROM json_each(?))
          AND NOT EXISTS (SELECT 1 FROM hone_numbers o JOIN hone_jobs k ON k.id=o.job
            WHERE (k.id=j.id OR (k.team_id=j.team_id AND k.game_id=j.game_id AND k.level='own'
                AND k.state NOT IN ('withdrawn','failed','cancelled')))
              AND o.person_id<>v.person_id AND o.disputed=0
              AND o.number=v.number%100 AND o.color IN (0,v.number/100))
          AND NOT EXISTS (SELECT 1 FROM json_each(j.request,'$.assignment.numbers') i
            WHERE i.value->>'$.released' AND i.value->>'$.number'=v.number%100
              AND i.value->>'$.color'=v.number/100)`,
      job,
      who,
    )
    .toArray()
    .flatMap((v) => {
      const color = printColor(v.number);
      return validColor(color)
        ? [{ person_id: v.person_id, number: printNumber(v.number), color }]
        : [];
    });
}

/** A sweater of ours in this film that one person wears, and their name. */
export type Named = { number: number; color: number; name: string };

/**
 * The names of our numbers in a film. Each person's own sweaters are matched as `figures` matches a player's. A sweater
 * that two are matched to has no name, and nor has one of somebody who asked to be left out.
 */
export function namesGrant(
  sql: Sql,
  viewer: Viewer,
  id: string,
): { prefix: string; named: Named[] } | undefined {
  const loc = granted(sql, viewer, id);
  if (!loc) return;
  const marks = hiddenIn(sql, viewer.teamId, filmOf(loc.prefix));
  const ours = figures(sql, { ...viewer, staff: true }, id);
  const linked = id.startsWith("game-")
    ? sql.exec<{ person_id: string }>(
        `SELECT DISTINCT person_id FROM (${assignedNumbers()}) WHERE job=?`,
        id.slice(5),
      )
    : sql.exec<{ person_id: string }>(
        "SELECT DISTINCT person_id FROM confirmed_scrimmage_film WHERE team_id=? AND local_date=?",
        viewer.teamId,
        id.slice(10),
      );
  const worn = new Map<
    string,
    { number: number; color: number; who: Set<string> }
  >();
  const people = linked.toArray().map((r) => r.person_id);
  for (const { person_id, number, color } of wornIn(
    sql,
    viewer.teamId,
    id,
    people,
  )) {
    const key = `${number}/${color}`;
    const some = worn.get(key) ?? { number, color, who: new Set<string>() };
    some.who.add(person_id);
    worn.set(key, some);
  }
  const left = excluded(sql);
  const one = [...worn.values()].flatMap(({ number, color, who }) => {
    const [person, second] = who;
    return person &&
      !second &&
      !left.has(person) &&
      !marked(marks, number, color) &&
      among(seal(ours), number, color)
      ? [{ number, color, person }]
      : [];
  });
  const names = namesOf(
    sql,
    one.map((s) => s.person),
  );
  const named = one.flatMap(({ number, color, person }) => {
    const name = names.get(person);
    return name && name !== "Player" ? [{ number, color, name }] : [];
  });
  return { prefix: madeIn(loc), named };
}

/** Rows alone: a film with a record and a sweater of ours, or of one person, that may be spoken of. */
export function onRows(sql: Sql, viewer: Viewer, id: string, person?: string) {
  const record = sql.exec(
    "SELECT 1 FROM hone_path_films WHERE team_id=? AND film=? AND parts<>'[]'",
    viewer.teamId,
    id,
  );
  if (!record.toArray().length) return false;
  const who =
    person === undefined
      ? { ...viewer, staff: true }
      : { ...viewer, staff: false, personId: person };
  return figures(sql, who, id).some(
    ({ number, color }) =>
      number === null ||
      !marked(hiddenIn(sql, viewer.teamId, id), number, color),
  );
}

/** The full replay, or nothing. */
export function granted(sql: Sql, viewer: Viewer, id: string) {
  const loc = replayLocation(sql, viewer, id, () => undefined);
  return loc && wholeReplay(loc) ? loc : undefined;
}

/**
 * All that a grant is made of, as stored, to tell later whether it is still the same: working every grant of a season
 * out again would hold the server. Nothing: this film would not be granted now.
 */
export function grantStands(sql: Sql, viewer: Viewer, id: string) {
  const loc = granted(sql, viewer, id);
  if (!loc) return;
  const film = filmOf(loc.prefix);
  return JSON.stringify([
    madeIn(loc),
    numbersAsStored(sql, viewer.teamId, film),
    hiddenIn(sql, viewer.teamId, film),
    isGame(sql, id),
    figures(sql, { ...viewer, staff: true }, id),
    figures(sql, { ...viewer, staff: false }, id),
    ownTaps(sql, viewer, id, film),
  ]);
}

const excluded = (sql: Sql) =>
  new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((r) => r.person_id),
  );

/** Who is noted as a goalie for a game's film. */
const goalies = (sql: Sql, id: string) =>
  new Set(
    id.startsWith("game-")
      ? sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM hone_numbers WHERE job=? AND goalie=1",
            id.slice(5),
          )
          .toArray()
          .map((r) => r.person_id)
      : [],
  );

/**
 * The viewer's answers as they count now. Another's "Me" stands in their way only while that player could say it now:
 * not left out, no goalie, and in a sweater that may be spoken of.
 */
export function answersOf(sql: Sql, viewer: Viewer, id: string, film: string) {
  return tapsOf(sql, viewer.teamId, film, viewer.personId ?? "", (people) => {
    const [left, goal] = [excluded(sql), goalies(sql, id)];
    const marks = hiddenIn(sql, viewer.teamId, film);
    return new Set(
      wornIn(sql, viewer.teamId, id, people).flatMap((w) =>
        left.has(w.person_id) ||
        goal.has(w.person_id) ||
        marked(marks, w.number, w.color)
          ? []
          : [w.person_id],
      ),
    );
  });
}

/** Nothing for who is no player here, and for who is left out or a goalie. */
function ownTaps(sql: Sql, viewer: Viewer, id: string, film: string) {
  const { admin, review, personId } = viewer;
  if (admin || review || !personId) return;
  if (excluded(sql).has(personId) || goalies(sql, id).has(personId)) return;
  const taps = answersOf(sql, viewer, id, film);
  return taps && { me: taps.me, not: taps.not };
}

export function recordGrant(
  sql: Sql,
  viewer: Viewer,
  id: string,
): RecordGrant | undefined {
  const loc = granted(sql, viewer, id);
  if (!loc) return;
  const film = filmOf(loc.prefix);
  const numbers = numbersOf(sql, viewer.teamId, film);
  const game = isGame(sql, id);
  const ours = seal(figures(sql, { ...viewer, staff: true }, id));
  const own = seal(figures(sql, { ...viewer, staff: false }, id));
  const taps = ownTaps(sql, viewer, id, film);
  return {
    ...(taps && { taps }),
    ...(loc.made && { made: loc.made }),
    prefix: madeIn(loc),
    seconds: loc.seconds,
    numbers,
    marks: hiddenIn(sql, viewer.teamId, film),
    game,
    ours,
    figures: viewer.staff ? ours : own,
    own,
    ...(!viewer.staff && { mates: true as const }),
    // Without a record a chart follows the map's own digits: nothing else keeps a player from one opponent.
    today: game && !numbers && !viewer.staff ? ours : "all",
  };
}

export type BodyGrant = { prefix: string; withheld: number[] };
/** What this viewer gets of a film's bodies now: all but the withheld paths, the same for everybody who gets the replay. */
export function bodyGrant(
  sql: Sql,
  viewer: Viewer,
  id: string,
): BodyGrant | undefined {
  const loc = granted(sql, viewer, id);
  const withheld = loc && withheldFrom(sql, viewer.teamId, filmOf(loc.prefix));
  return withheld && { prefix: madeIn(loc), withheld };
}

/** The one color whose charts the grant opens: undefined where it opens every one, 0 where none. */
export const chartColor = ({ today }: Pick<RecordGrant, "today">) =>
  today === "all" ? undefined : (open(today)[0]?.color ?? 0);

const among = (some: Figures, number: number | null, color: number | null) =>
  number !== null &&
  open(some).some(
    (s) => (s.number === null || s.number === number) && s.color === color,
  );

/**
 * The numbers of a film against the sides its paths are on. In another color than its path's a number was misread: the
 * row stays without a color, so it is nobody's, and nothing is carried over it.
 */
function sided(
  { game, numbers }: Pick<RecordGrant, "game" | "numbers">,
  sides: Head["sides"],
  paths: readonly PathRow[],
) {
  const on = new Map(
    paths.map(([path, , , side]) => [path, side && sides[side]]),
  );
  const against = (path: number, color: number) =>
    (on.get(path) ?? color) !== color;
  return {
    rows: (numbers ?? []).map(
      (row): NumberRow =>
        row[2] !== null && against(row[0], row[2])
          ? (row.with(2, null) as NumberRow)
          : row,
    ),
    against,
    /** Whether a path can be somebody in this color. In a game not while its side is not known. */
    fits: (path: number, color: number) =>
      game ? on.get(path) === color : !against(path, color),
  };
}

/** The numbers of both sides, each on a path of its own side. */
export function sidedRows(
  film: Pick<RecordGrant, "game" | "numbers">,
  sides: Head["sides"],
  paths: readonly PathRow[],
): NumberRow[] {
  const { rows, fits } = sided(film, sides, paths);
  return rows.filter(([path, , color]) => color !== null && fits(path, color));
}

/**
 * The rows anybody is told of, Captains too. Nothing about one opponent before version 3 of the privacy text is live:
 * only sweaters of our own, and in a game none on a path that is not known to be on our side.
 */
export const ourRows = (
  grant: Pick<RecordGrant, "game" | "ours" | "numbers">,
  sides: Head["sides"],
  paths: readonly PathRow[],
): NumberRow[] =>
  sidedRows(grant, sides, paths).filter(([, number, color]) =>
    among(grant.ours, number, color),
  );

/**
 * `ourRows` as carried, from moment `first` to `last`: each stretch of a path over which a number of our own is said,
 * also before and after where it was read. Rows [path, number, color, first, last, sure].
 */
export function carriedRows(
  grant: Pick<RecordGrant, "game" | "ours" | "numbers">,
  record: GameRecord,
  shifts: readonly Shift[],
  sides: Head["sides"],
  paths: readonly PathRow[],
  first: number,
  last: number,
) {
  const { rows, fits } = sided(grant, sides, paths);
  const said = carry(record, shifts, rows);
  const out: number[][] = [];
  for (const [path, , , , , from, to] of paths) {
    let open: number[] | undefined;
    for (let m = Math.max(from, first); m <= Math.min(to, last); m++) {
      const { number, color, sure } = said.at(path, m / RATE);
      if (
        number === null ||
        color === null ||
        sure === null ||
        !among(grant.ours, number, color) ||
        !fits(path, color)
      )
        open = undefined;
      else if (open?.[1] === number && open[2] === color && open[5] === sure)
        open[4] = m;
      else {
        open = [path, number, color, m, m, sure];
        out.push(open);
      }
    }
  }
  return out;
}

/** The same for the map, the jumps and one sweater's chart. Where the team plays itself they tell every number. */
export const toldBy = (grant: RecordGrant): Told => ({
  // A stretch nobody can tell has no number to show.
  rows: grant.numbers?.filter((row) => row[1] !== UNKNOWN),
  marks: grant.marks,
  bySide: grant.game
    ? (sides, paths) => ourRows(grant, sides, paths)
    : undefined,
});

/** Somebody in a sweater: what is theirs, a whole shift or a stretch of a path, and from when to when they are on the ice. */
type Wearer = {
  shift: number | null;
  path: number | null;
  first: number;
  last: number;
  on: number;
  off: number;
};
type Wearers = { number: number; color: number; worn: Wearer[] };

/** Everybody who wears a sweater, by number and color. */
function wearersOf(
  said: Carried,
  shifts: readonly Shift[],
  rows: readonly NumberRow[],
): Wearers[] {
  const on = new Map<number, [shift: Shift, first: number, last: number][]>();
  for (const shift of shifts)
    for (const [path, first, last] of shift.parts)
      on.set(path, [...(on.get(path) ?? []), [shift, first, last]]);
  const read = new Map<number, NumberRow[]>();
  for (const row of rows) read.set(row[0], [...(read.get(row[0]) ?? []), row]);
  /** The same person is on the ice for the whole shift, up to where somebody else's number is read in it. */
  const present = (
    shift: Shift,
    [, number, color, , , first, last]: NumberRow,
  ) => {
    const others = shift.parts.flatMap(([path, a, b]) =>
      (read.get(path) ?? []).filter(
        (r) => (r[1] !== number || r[2] !== color) && a <= r[6] && r[5] <= b,
      ),
    );
    return {
      on: others.some((r) => r[5] < first) ? first : shift.on,
      off: others.some((r) => r[5] > last) ? last : shift.off,
    };
  };
  const all = new Map<string, Wearers>();
  for (const row of rows) {
    const [path, number, color, , , first, last] = row;
    if (!path || number === null || color === null) continue;
    const key = `${number}/${color}`;
    const some: Wearers = all.get(key) ?? { number, color, worn: [] };
    all.set(key, some);
    const { worn } = some;
    const add = (shift: Shift | null, from: number, to: number) => {
      if (from <= to)
        worn.push({
          ...{ shift: shift?.id ?? null, path, first: from, last: to },
          ...(shift ? present(shift, row) : { on: from, off: to }),
        });
    };
    const parts = (on.get(path) ?? []).filter(
      ([, a, b]) => a <= last && first <= b,
    );
    // Past its shift's part a row is not a second person.
    if (!parts.length) add(null, first, last);
    for (const [shift, a, b] of parts)
      if (said.whole(shift.id) === null)
        add(shift, Math.max(a, first), Math.min(b, last));
      else if (!worn.some((w) => w.shift === shift.id && w.path === null))
        worn.push({
          ...{ shift: shift.id, path: null },
          ...{ first: shift.on, last: shift.off },
          ...{ on: shift.on, off: shift.off },
        });
  }
  return [...all.values()];
}

/**
 * Two in one sweater on the ice at one moment are two people. Which of them is the viewer nobody can tell, however often
 * either was read: neither is.
 */
function twoAtOnce(all: Wearers[]) {
  const out = new Set<Wearer>();
  for (const { worn } of all) {
    worn.sort((a, b) => a.on - b.on);
    for (const [i, a] of worn.entries())
      for (const b of worn.slice(i + 1)) {
        if (b.on > a.off) break;
        if (a.shift === null || a.shift !== b.shift) out.add(a).add(b);
      }
  }
  return out;
}

/**
 * The first moments from which a path is in other hands: of another shift, or of none. Nothing says whose.
 */
function cutsOf(
  shifts: readonly Shift[],
  paths: readonly PathRow[],
  ours: (path: number) => boolean,
): Readers["cuts"] {
  const on = new Map<number, [first: number, last: number, shift: number][]>();
  for (const { id, parts } of shifts)
    for (const [path, first, last] of parts)
      on.set(path, [...(on.get(path) ?? []), [first, last, id]]);
  return paths.flatMap(([path, , , , , from, to]) => {
    const some = (on.get(path) ?? []).sort((a, b) => a[0] - b[0]);
    if (!some.length || !ours(path)) return [];
    const cuts = new Set<number>();
    let held: (typeof some)[number] | undefined;
    for (const part of some) {
      if (held?.[2] !== part[2]) {
        if (held && held[1] + 1 < part[0]) cuts.add(held[1] + 1);
        if (part[0] > from) cuts.add(part[0]);
      }
      held = part;
    }
    if (held && held[1] < to) cuts.add(held[1] + 1);
    return [...cuts].map((moment): Readers["cuts"][number] => [path, moment]);
  });
}

/** What the viewer of a grant may count, on the shifts of its record. */
export type Readers = {
  /** Where this shift counts at this moment, if the viewer may see whose it is then. */
  figure(shift: number, at: number): Spot | null;
  /** Whose moment of a path this surely is, if the viewer may see their figures: the same word for the same sweater. */
  who(path: number, at: number): string | null;
  /** Whether this moment of a path is surely somebody whose figures the viewer may see. */
  theirs(path: number, at: number): boolean;
  /** The paths that are such a person's from end to end, for the page: one that changes hands is nobody's here. */
  paths: number[];
  /** The same for the viewer's own sweater alone. */
  own: number[];
  /** The shifts that are the viewer's own, out of `players`. */
  mine: Set<number>;
  /** The sweaters of ours, color and number, that two wear at once. */
  twice: [color: number, number: number][];
  /** Where a path of ours passes into other hands, as `cutsOf`. */
  cuts: [path: number, moment: number][];
  /** The same for the heat map, the skate line and the time by zone. */
  today: "all" | number[];
  /** The shifts of each such player whose number is carried from on to off. */
  players: number[][];
  /** The same shifts by the sweater. */
  sweaters: { number: number; color: number; shifts: number[] }[];
  /** Why an answer cannot make a shift the viewer's, if it cannot. */
  barred: (shift: number) => "read" | "overlap" | undefined;
};

/** The one way from a grant to somebody's figures. Throws on numbers that do not fit the record. */
export function figuresOf(
  grant: Pick<
    RecordGrant,
    "game" | "numbers" | "ours" | "figures" | "own" | "today" | "taps"
  > &
    Partial<Pick<RecordGrant, "marks">>,
  record: GameRecord,
  shifts: readonly Shift[],
  sides: Head["sides"],
  ends: readonly PathRow[],
): Readers {
  const { rows, against, fits } = sided(grant, sides, ends);
  const said = carry(record, shifts, rows);
  const all = wearersOf(said, shifts, rows);
  const out = twoAtOnce(all);
  const twice = all.flatMap(({ number, color, worn }): Readers["twice"] =>
    worn.some((w) => out.has(w)) && among(grant.ours, number, color)
      ? [[color, number]]
      : [],
  );
  const parts = new Map(shifts.map((s) => [s.id, s.parts]));
  const byPath = new Map<number, NumberRow[]>();
  for (const row of rows)
    byPath.set(row[0], [...(byPath.get(row[0]) ?? []), row]);
  // A whole shift is somebody's in this color if none of its paths is the other side's and one it was read on is theirs.
  const possible = ({ shift, path }: Wearer, color: number) => {
    if (path !== null) return fits(path, color);
    const some = parts.get(shift ?? 0) ?? [];
    return (
      !some.some(([id]) => against(id, color)) &&
      some.some(
        ([id, a, b]) =>
          fits(id, color) &&
          byPath.get(id)?.some((r) => a <= r[6] && r[5] <= b),
      )
    );
  };
  for (const { color, worn } of all)
    for (const w of worn) if (!possible(w, color)) out.add(w);
  const wholes = new Set<number | null>();
  const stretches = new Map<number, Wearer[]>();
  for (const w of all.flatMap((some) => some.worn))
    if (out.has(w)) continue;
    else if (w.path === null) wholes.add(w.shift);
    else stretches.set(w.path, [...(stretches.get(w.path) ?? []), w]);

  const own = (number: number, color: number) =>
    among(grant.own, number, color);
  // The viewer's answers, each on their own sweater of the shift's color. A goalie's shifts are never theirs by a tap.
  const answered = new Map<number, [number: number, color: number]>();
  const denied = new Set<number>(grant.taps?.not);
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const unmarked = (number: number, color: number) =>
    !marked(grant.marks ?? [], number, color);
  // When the viewer is on the ice already, in which shift.
  const held = all.flatMap(({ number, color, worn }) =>
    own(number, color) && unmarked(number, color)
      ? worn.flatMap((w) => {
          if (out.has(w) || denied.has(w.shift ?? 0)) return [];
          if (w.path === null)
            return [{ shift: w.shift, from: w.on, to: w.off }];
          const sure = byPath
            .get(w.path)
            ?.some((r) => r[4] >= him && w.first <= r[6] && r[5] <= w.last);
          return sure ? [{ shift: w.shift, from: w.first, to: w.last }] : [];
        })
      : [],
  );
  /** Why no answer can make a shift the viewer's: it is surely somebody else's, or they are on the ice in another. */
  const barred = (id: number): "read" | "overlap" | undefined => {
    const shift = byId.get(id);
    if (!shift) return;
    const another = shift.parts.some(([path, a, b]) =>
      byPath
        .get(path)
        ?.some(
          ([, number, color, , sure, first, last]) =>
            number !== null &&
            color !== null &&
            !own(number, color) &&
            (sure >= him || said.whole(id) === number) &&
            a <= last &&
            first <= b,
        ),
    );
    if (another) return "read";
    const meanwhile = held.some(
      (h) => h.shift !== id && h.from <= shift.off && shift.on <= h.to,
    );
    return meanwhile ? "overlap" : undefined;
  };
  const tapped = new Set(grant.taps?.me);
  // In the order they were skated, so that of two that overlap always the same one counts.
  for (const { id, side, kind, on, off } of shifts.toSorted(
    (a, b) => a.on - b.on,
  )) {
    if (kind !== "skater" || !tapped.has(id) || barred(id)) continue;
    const color = side && sides[side];
    const mine = open(grant.own).find(
      (s) =>
        s.number !== null && s.color === color && unmarked(s.number, s.color),
    );
    if (!mine) continue;
    answered.set(id, [mine.number as number, mine.color]);
    held.push({ shift: id, from: on, to: off });
  }
  const onShift = new Map<
    number,
    [first: number, last: number, id: number][]
  >();
  for (const { id, parts: some } of shifts)
    if (answered.has(id) || denied.has(id))
      for (const [path, first, last] of some)
        onShift.set(path, [...(onShift.get(path) ?? []), [first, last, id]]);
  const tappedAt = (path: number, at: number) => {
    const m = Math.floor(at * RATE + 0.5);
    return onShift.get(path)?.find(([a, b]) => a <= m && m <= b)?.[2];
  };

  const who = (path: number, at: number) => {
    const id = tappedAt(path, at);
    const worn = id === undefined ? undefined : answered.get(id);
    if (worn) return `${worn[0]}/${worn[1]}`;
    const read = asRead(path, at);
    if (id === undefined || !read || !denied.has(id)) return read;
    const [number, color] = read.split("/").map(Number) as [number, number];
    return own(number, color) ? null : read;
  };
  const asRead = (path: number, at: number) => {
    const { shift, number, color, sure } = said.at(path, at);
    if (sure === null || sure < him || !among(grant.figures, number, color))
      return null;
    const m = Math.floor(at * RATE + 0.5);
    const alone =
      shift !== null && said.whole(shift) !== null
        ? wholes.has(shift)
        : stretches.get(path)?.some((w) => w.first <= m && m <= w.last);
    return alone ? `${number}/${color}` : null;
  };
  const seen = (path: number, at: number) => who(path, at) !== null;

  /** Every number on such a path and on the shifts it is in is theirs, and none of them is worn by two at once. */
  function paths(some: Figures) {
    const found = new Map(
      [...byPath].map(([path, r]) => [path, { rows: [...r], known: true }]),
    );
    const lost = new Set([...out].flatMap((w) => w.path ?? []));
    for (const { id, parts } of shifts) {
      const near = parts.flatMap(([path]) => byPath.get(path) ?? []);
      const whole = said.whole(id) !== null;
      for (const [path] of parts) {
        const one = found.get(path) ?? { rows: [], known: false };
        one.rows.push(...near);
        one.known ||= whole;
        found.set(path, one);
        if (whole && !wholes.has(id)) lost.add(path);
      }
    }
    return [...found]
      .filter(
        ([path, one]) =>
          path > 0 &&
          one.known &&
          !lost.has(path) &&
          one.rows.every((r) => among(some, r[1], r[2])),
      )
      .map(([path]) => path)
      .sort((a, b) => a - b);
  }

  const shiftsOf = (some: Figures) =>
    all.flatMap(({ number, color, worn }) => {
      const same = worn.flatMap((w) =>
        w.path === null && w.shift !== null && !out.has(w) ? [w.shift] : [],
      );
      return same.length && among(some, number, color)
        ? [{ number, color, shifts: same }]
        : [];
    });
  /** With the viewer's answers: a shift joins their own sweater, or leaves it. */
  const byTaps = (some: Figures) => {
    const found = shiftsOf(some).map((s) =>
      own(s.number, s.color)
        ? { ...s, shifts: s.shifts.filter((id) => !denied.has(id)) }
        : s,
    );
    for (const [id, [number, color]] of answered) {
      if (!among(some, number, color)) continue;
      const one = found.find((s) => s.number === number && s.color === color);
      if (!one) found.push({ number, color, shifts: [id] });
      else if (!one.shifts.includes(id)) one.shifts = [...one.shifts, id];
    }
    return found.filter((s) => s.shifts.length);
  };
  const sweaters = byTaps(grant.figures);
  /** The paths that are theirs from end to end, by their answers as well. */
  const ownPaths = (some: Figures, found: number[]) => {
    const of = (id: number) =>
      shifts.find((s) => s.id === id)?.parts.map((p) => p[0]) ?? [];
    const gone = new Set(
      [...denied].flatMap(of).filter((path) => {
        const [number, color] = (byPath.get(path)?.[0] ?? []).slice(1, 3);
        return number != null && color != null && own(number, color);
      }),
    );
    const more = [...answered]
      .filter(([, [number, color]]) => among(some, number, color))
      .flatMap(([id]) => of(id));
    return [...new Set([...found, ...more])]
      .filter((path) => !gone.has(path))
      .sort((a, b) => a - b);
  };

  return {
    barred,
    figure(shift, at) {
      const path = said.path(shift, at);
      if (path === null || !seen(path, at)) return null;
      if (!answered.has(shift)) return said.himself(shift, at);
      const spot = said.show(shift, at);
      return spot?.as === "seen" ? spot : null;
    },
    who,
    theirs: seen,
    paths: ownPaths(grant.figures, paths(grant.figures)),
    own: ownPaths(grant.own, paths(grant.own)),
    today: grant.today === "all" ? "all" : paths(grant.today),
    players: sweaters.map((s) => s.shifts),
    sweaters,
    mine: new Set(byTaps(grant.own).flatMap((s) => s.shifts)),
    twice,
    cuts: cutsOf(shifts, ends, (path) =>
      open(grant.ours).some((s) => fits(path, s.color)),
    ),
  };
}

/** `who` of the figures for everybody in these sweaters of ours, for what is kept of a game without its record. */
export function whoWears(
  film: Pick<RecordGrant, "game" | "numbers">,
  sweaters: Sweater[],
  shifts: readonly Shift[],
  sides: Head["sides"],
  ends: readonly PathRow[],
): Readers["who"] {
  const all = seal(sweaters);
  return figuresOf(
    { ...film, ours: all, figures: all, own: all, today: "all" },
    // Only showing a player asks the record.
    undefined as never,
    shifts,
    sides,
    ends,
  ).who;
}

/**
 * The sweaters that are the viewer's own here and that may be spoken of, and whether somebody else of the team wears
 * one of them as well.
 */
export function ownSweaters(
  sql: Sql,
  viewer: Viewer,
  id: string,
  grant: Pick<RecordGrant, "own" | "marks">,
) {
  const mine = open(grant.own).flatMap(({ number, color }) =>
    number !== null && !marked(grant.marks, number, color)
      ? [{ number, color }]
      : [],
  );
  const shared = wornIn(
    sql,
    viewer.teamId,
    id,
    teamMemberIds(sql, viewer.teamId),
  )
    .filter((w) => w.person_id !== viewer.personId)
    .flatMap(({ number, color }) => `${number}/${color}`);
  return mine.map((s) => ({
    ...s,
    shared: shared.includes(`${s.number}/${s.color}`),
  }));
}

/** Whether today's heat map, skate line and time by zone of one sweater are open to the viewer. */
export const todayFor = (
  grant: Pick<RecordGrant, "today">,
  number: number,
  color: number,
) => grant.today === "all" || among(grant.today, number, color);
