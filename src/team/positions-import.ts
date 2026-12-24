import { NO_FIRST_CHOICE, RANK_TWICE } from "../copy";
import { InputError } from "../errors";
import { numbersOf, sameNumber, spellingsOf } from "../people/facts";
import { normalizeName, scoreCandidate } from "./league/matching";
import {
  importMayReplace,
  POSITIONS,
  type Position,
  type Positions,
  readPositions,
  SKATER_POSITIONS,
  savePositions,
  validatePositions,
} from "./positions";
import { rosterRankedMany } from "./roster";

type Sql = Pick<SqlStorage, "exec">;

/** The team_audit subject of one import (the summary); each ranking it wrote is a row of subject `positions`. */
export const POSITIONS_IMPORT = "positions-import";
const PERSON_AUDIT = "positions";
const AUDITED = 200;
const CELL = 80;
const MAX_CHARS = 200_000;
const MAX_ROWS = 1000;
const LISTED = 200;

const COLUMNS: Record<string, string> = {
  name: "name",
  player: "name",
  playername: "name",
  fullname: "name",
  first: "first",
  firstname: "first",
  givenname: "first",
  last: "last",
  lastname: "last",
  surname: "last",
  familyname: "last",
  number: "number",
  num: "number",
  jersey: "number",
  jerseynumber: "number",
  discord: "discord",
  discordname: "discord",
  discordusername: "discord",
  username: "discord",
  center: "C",
  centre: "C",
  c: "C",
  wing: "W",
  winger: "W",
  w: "W",
  defense: "D",
  defence: "D",
  defenseman: "D",
  d: "D",
  goalie: "G",
  goalkeeper: "G",
  goaltender: "G",
  g: "G",
};

export type CsvRow = {
  line: number;
  name: string;
  number: string;
  discord: string;
  cells: Record<Position, string>;
};

/** Cells of every row: quoted fields, doubled quotes, line breaks inside quotes, any of CRLF, LF, CR. */
function cells(
  text: string,
  delimiter: string,
): { cells: string[]; line: number }[] {
  const rows: { cells: string[]; line: number }[] = [];
  let line = 1;
  let start = 1;
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (char === "\r" || (char === "\n" && text[at - 1] !== "\r")) line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at++;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at++;
      row.push(cell);
      rows.push({ cells: row, line: start });
      row = [];
      cell = "";
      start = line;
    } else cell += char;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push({ cells: row, line: start });
  }
  return rows;
}

/** A cell without control or bidi characters, cut to a short length. */
const clean = (cell: string) =>
  cell
    .replace(/[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "")
    .trim()
    .slice(0, CELL);

/** The sign-up export: a header row (any case or order), then one player per row. Blank rows are ignored. */
export function parsePositionsCsv(input: unknown): CsvRow[] {
  if (typeof input !== "string" || !input.trim())
    throw new InputError("Choose a file.");
  if (input.length > MAX_CHARS) throw new InputError("That file is too large.");
  const text = input.replace(/^\uFEFF/, "");
  const first = text.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const delimiter =
    [",", ";", "\t"].sort(
      (a, b) => first.split(b).length - first.split(a).length,
    )[0] ?? ",";
  const all = cells(text, delimiter);
  const header = (all[0]?.cells ?? []).map(
    (cell) => COLUMNS[cell.toLowerCase().replace(/[^a-z]/g, "")] ?? "",
  );
  const at = (column: string) => header.indexOf(column);
  const named = at("name") >= 0 || at("first") >= 0 || at("last") >= 0;
  if ((!named && at("discord") < 0) || POSITIONS.some((p) => at(p) < 0))
    throw new InputError(
      "Add columns for name, center, wing, defense and goalie.",
    );
  const rows: CsvRow[] = [];
  for (const { cells: raw, line } of all.slice(1)) {
    if (raw.every((cell) => !cell.trim())) continue;
    if (rows.length >= MAX_ROWS)
      throw new InputError(`Use ${MAX_ROWS} players or fewer.`);
    const get = (column: string) => clean(raw[at(column)] ?? "");
    rows.push({
      line,
      name:
        at("name") >= 0
          ? get("name")
          : [get("first"), get("last")].filter(Boolean).join(" "),
      number: get("number"),
      discord: get("discord"),
      cells: Object.fromEntries(POSITIONS.map((p) => [p, get(p)])) as Record<
        Position,
        string
      >,
    });
  }
  if (!rows.length) throw new InputError("The file has no players.");
  return rows;
}

/** A rank as written: 1 to 4, "1st", or blank, No, N, none or a dash for "will not play". Anything else is invalid. */
function rankOf(cell: string): string | null {
  const text = cell.trim().toLowerCase();
  if (/^(|-|n|no|none)$/.test(text)) return null;
  const rank = text.replace(/^([1-4])(st|nd|rd|th)$/, "$1");
  if (!/^[1-4]$/.test(rank)) throw new InputError("Use 1 to 4 or No");
  return rank;
}

export type Pool = {
  id: string;
  name: string;
  number: string;
  member: string | null;
  /** The names of people merged into this one: a row naming them reaches this person. */
  merged?: string[];
};
export type Index = {
  words: Map<string, Pool[]>;
  discord: Map<string, Pool[]>;
  all: Pool[];
};

const wordsOf = (text: string) =>
  normalizeName(text).split(" ").filter(Boolean);
const push = (map: Map<string, Pool[]>, key: string, person: Pool) => {
  const list = map.get(key);
  if (list) list.push(person);
  else map.set(key, [person]);
};
const folded = (text: string) => text.trim().toLowerCase();

/** Everyone an import can reach: people not merged away, each carrying the names of those merged into them. */
export function livePool(sql: Sql): Pool[] {
  const live = sql
    .exec<Omit<Pool, "name" | "merged">>(
      `SELECT people.id, people.number, members.name AS member
       FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
       WHERE people.merged_into IS NULL
         AND NOT EXISTS (SELECT 1 FROM review_flags WHERE subject = 'person:' || people.id AND flag = 'ignore')`,
    )
    .toArray();
  const numbers = numbersOf(sql);
  // Every person's names, the one they go by first.
  const spelled = spellingsOf(sql);
  const pool: Pool[] = live.map((person) => ({
    ...person,
    name: spelled.get(person.id)?.[0] ?? "",
    number: numbers.get(person.id) ?? "",
  }));
  const byId = new Map(pool.map((person) => [person.id, person]));
  const into = new Map(
    sql
      .exec<{ id: string; merged_into: string }>(
        "SELECT id, merged_into FROM people WHERE merged_into IS NOT NULL",
      )
      .toArray()
      .map((row) => [row.id, row] as const),
  );
  for (const row of into.values()) {
    let target: string | undefined = row.merged_into;
    for (let hops = 0; target && into.has(target) && hops < 50; hops++)
      target = into.get(target)?.merged_into;
    const survivor = target ? byId.get(target) : undefined;
    const names = spelled.get(row.id) ?? [];
    if (survivor && names.length)
      survivor.merged = [...(survivor.merged ?? []), ...names];
  }
  return pool;
}

/** The pool indexed once per import: by every word of a name, and by Discord name. */
export function indexOf(all: Pool[]): Index {
  const index: Index = { words: new Map(), discord: new Map(), all };
  for (const person of all) {
    const seen = new Set<string>();
    for (const text of [
      person.name,
      person.member ?? "",
      ...(person.merged ?? []),
    ])
      for (const word of wordsOf(text))
        if (!seen.has(word)) {
          seen.add(word);
          push(index.words, word, person);
        }
    if (person.member && normalizeName(person.member))
      push(index.discord, folded(person.member), person);
  }
  return index;
}

/**
 * The one person a row names. A name is evidence the way the league matching reads it; a Discord name is
 * evidence only when it is a real name (not "-" or emoji) and equals the person's exactly. When both are
 * given they must agree. A number settles a tie among people the evidence leaves. Never a guess.
 */
export function match(
  index: Index,
  row: CsvRow,
): { id: string } | { reason: string } {
  const named = normalizeName(row.name) ? row.name : "";
  const handle = normalizeName(row.discord) ? folded(row.discord) : "";
  let nameHits: Pool[] = [];
  if (named) {
    const words = wordsOf(named);
    const near = new Set(
      words.length > 1
        ? words.flatMap((word) => index.words.get(word) ?? [])
        : index.all,
    );
    nameHits = [...near].filter(
      (person) =>
        scoreCandidate(
          {
            id: person.id,
            names: [
              person.name,
              person.member ?? "",
              ...(person.merged ?? []),
            ].filter(Boolean),
            number: person.number,
            role: false,
          },
          { name: named, number: row.number },
          false,
        )?.evidence.includes("name") ?? false,
    );
  }
  const discordHits = handle ? (index.discord.get(handle) ?? []) : [];
  let found: Pool[];
  if (!named && !handle) return { reason: "No match" };
  if (named && discordHits.length) {
    found = nameHits.filter((person) => discordHits.includes(person));
    if (!found.length) return { reason: "Name and Discord name differ" };
  } else found = named ? nameHits : discordHits;
  if (found.length === 1) return { id: (found[0] as Pool).id };
  if (!found.length) return { reason: "No match" };
  const numbered = found.filter((person) =>
    sameNumber(person.number, row.number),
  );
  if (numbered.length === 1) return { id: (numbered[0] as Pool).id };
  return { reason: "More than one match" };
}

export type ImportRow = { line: number; name: string; reason: string };
export type PositionsImport = {
  matched: number;
  /** Kept as they are: the person or a Captain already set them. */
  kept: number;
  unmatched: number;
  invalid: number;
  /** The rows not imported, each with its reason. */
  rows: ImportRow[];
  imported: number;
};

const REASONS: Record<string, string> = {
  [RANK_TWICE]: "Rank used twice",
  [NO_FIRST_CHOICE]: "No first choice",
};

const samePositions = (a: Positions, b: Positions) =>
  a.kind === b.kind &&
  SKATER_POSITIONS.every((p) => a.ranking?.[p] === b.ranking?.[p]);

/**
 * A file ranks all four columns 1 to 4 or No, each rank once, with a 1st choice. Goalie 1st is a Goalie; anything else
 * is a Skater whose skating ranks close up without Goalie (Center 1st, Goalie 2nd, Wing 3rd is Center 1st, Wing 2nd).
 */
function fromColumns(cells: Record<string, string | null>): Positions {
  const columns = Object.fromEntries(
    POSITIONS.map((p) => [p, cells[p] == null ? null : Number(cells[p])]),
  ) as Record<Position, number | null>;
  const ranks = POSITIONS.map((p) => columns[p]).filter((r) => r !== null);
  if (new Set(ranks).size !== ranks.length) throw new InputError(RANK_TWICE);
  if (!ranks.includes(1)) throw new InputError(NO_FIRST_CHOICE);
  if (columns.G === 1) return validatePositions({ kind: "goalie" });
  const order = SKATER_POSITIONS.filter((p) => columns[p] !== null).sort(
    (a, b) => (columns[a] as number) - (columns[b] as number),
  );
  return validatePositions({
    kind: "skater",
    ...Object.fromEntries(
      SKATER_POSITIONS.map((p) => [
        p,
        order.includes(p) ? order.indexOf(p) + 1 : null,
      ]),
    ),
  });
}

/**
 * Reads the file, matches each row to a person and, unless `dryRun`, saves each ranking through the same
 * `savePositions` the Positions modal uses (source import). A ranking a person or a Captain set is kept. One
 * transaction: the lineups of the people changed are rebuilt once at the end.
 */
export function importPositions(
  sql: Sql,
  csv: unknown,
  actorId: string,
  dryRun: boolean,
  now = Date.now(),
): PositionsImport {
  const parsed = parsePositionsCsv(csv);
  const index = indexOf(livePool(sql));
  const result: PositionsImport = {
    matched: 0,
    kept: 0,
    unmatched: 0,
    invalid: 0,
    rows: [],
    imported: 0,
  };
  const skip = (row: CsvRow, reason: string) =>
    result.rows.push({
      line: row.line,
      name: row.name || row.discord || "No name",
      reason,
    });
  const wanted = new Map<string, { row: CsvRow; ranking: Positions }[]>();
  for (const row of parsed) {
    if (!row.name && !row.discord) {
      result.invalid++;
      skip(row, "No name");
      continue;
    }
    let ranking: Positions;
    try {
      ranking = fromColumns(
        Object.fromEntries(POSITIONS.map((p) => [p, rankOf(row.cells[p])])),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      result.invalid++;
      skip(row, REASONS[error.message] ?? error.message);
      continue;
    }
    const found = match(index, row);
    if ("reason" in found) {
      result.unmatched++;
      skip(row, found.reason);
      continue;
    }
    const list = wanted.get(found.id) ?? [];
    list.push({ row, ranking });
    wanted.set(found.id, list);
  }
  const changed: string[] = [];
  let unaudited = 0;
  for (const [id, list] of wanted) {
    const [first, ...rest] = list as [(typeof list)[number], ...typeof list];
    const same = rest.every((other) =>
      samePositions(other.ranking, first.ranking),
    );
    if (!same) {
      for (const { row } of list) {
        result.unmatched++;
        skip(row, "Listed twice with different positions");
      }
      continue;
    }
    for (const { row } of rest) {
      result.unmatched++;
      skip(row, "Listed twice");
    }
    const saved = readPositions(sql, id);
    if (!importMayReplace(saved)) {
      result.kept++;
      continue;
    }
    result.matched++;
    if (dryRun) continue;
    if (saved && samePositions(saved, first.ranking)) continue;
    if (
      !savePositions(
        sql,
        id,
        { kind: first.ranking.kind, ...first.ranking.ranking },
        "import",
        actorId,
        now,
        false,
      )
    )
      continue;
    result.imported++;
    changed.push(id);
    if (changed.length > AUDITED) unaudited++;
    else
      sql.exec(
        "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, ?, ?, ?, ?, ?, ?)",
        id,
        PERSON_AUDIT,
        JSON.stringify(
          saved
            ? { kind: saved.kind, ranking: saved.ranking, source: saved.source }
            : null,
        ),
        JSON.stringify({
          kind: first.ranking.kind,
          ranking: first.ranking.ranking,
          source: "import",
          line: first.row.line,
        }),
        actorId,
        now,
      );
  }
  result.rows = result.rows.slice(0, LISTED);
  if (dryRun) return result;
  rosterRankedMany(sql, changed, now);
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, NULL, ?, NULL, ?, ?, ?)",
    POSITIONS_IMPORT,
    JSON.stringify({
      imported: result.imported,
      kept: result.kept,
      unmatched: result.unmatched,
      invalid: result.invalid,
      ...(unaudited ? { unlisted: unaudited } : {}),
    }),
    actorId,
    now,
  );
  return result;
}
