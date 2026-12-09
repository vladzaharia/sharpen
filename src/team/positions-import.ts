import { InputError } from "../errors";
import { normalizeName, scoreCandidate } from "./league/matching";
import {
  POSITIONS,
  type Position,
  readRanking,
  saveRanking,
  validateRanking,
} from "./positions";

type Sql = Pick<SqlStorage, "exec">;

/** The team_audit subject of one import; the latest one is where a person's own newer entry is kept. */
export const POSITIONS_IMPORT = "positions-import";
const MAX_CHARS = 200_000;
const MAX_ROWS = 1000;
const LISTED = 200;

const COLUMNS: Record<string, string> = {
  name: "name",
  player: "name",
  playername: "name",
  fullname: "name",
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
function cells(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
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
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** The sign-up export: a header row (any case or order), then one player per row. Blank rows are ignored. */
export function parsePositionsCsv(input: unknown): CsvRow[] {
  if (typeof input !== "string" || !input.trim())
    throw new InputError("Choose a file.");
  if (input.length > MAX_CHARS) throw new InputError("That file is too large.");
  const text = input.replace(/^﻿/, "");
  const first = text.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const delimiter =
    [",", ";", "\t"].sort(
      (a, b) => first.split(b).length - first.split(a).length,
    )[0] ?? ",";
  const all = cells(text, delimiter);
  const header = (all[0] ?? []).map(
    (cell) => COLUMNS[cell.toLowerCase().replace(/[^a-z]/g, "")] ?? "",
  );
  const at = (column: string) => header.indexOf(column);
  if ((at("name") < 0 && at("discord") < 0) || POSITIONS.some((p) => at(p) < 0))
    throw new InputError(
      "Add columns for name, center, wing, defense and goalie.",
    );
  const rows: CsvRow[] = [];
  for (const [index, raw] of all.slice(1).entries()) {
    if (raw.every((cell) => !cell.trim())) continue;
    if (rows.length >= MAX_ROWS)
      throw new InputError(`Use ${MAX_ROWS} players or fewer.`);
    const get = (column: string) => (raw[at(column)] ?? "").trim();
    rows.push({
      line: index + 2,
      name: get("name"),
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

/** A rank as written: 1 to 4, "1st", or blank, No, N, none or a dash for "will not play". Anything else is left for validation. */
function rankOf(cell: string): string | null {
  const text = cell.trim().toLowerCase();
  if (/^(|-|x|n|no|none)$/.test(text)) return null;
  return text.replace(/^([1-4])(st|nd|rd|th)$/, "$1");
}

type Pool = { id: string; name: string; number: string; member: string | null };

/** The one person a row names: the same name rule as the league matching, a number or Discord name settling a tie. Null when none or more than one. */
function match(pool: Pool[], row: CsvRow): { id: string } | { reason: string } {
  const named = row.name || row.discord;
  const found = pool.flatMap((person) => {
    const scored = scoreCandidate(
      {
        id: person.id,
        names: [person.name, person.member ?? ""].filter(Boolean),
        number: person.number,
        role: false,
      },
      { name: named, number: row.number },
      false,
    );
    const exact =
      row.discord &&
      person.member &&
      normalizeName(person.member) === normalizeName(row.discord);
    const name = scored?.evidence.includes("name") ?? false;
    return name || exact
      ? [{ id: person.id, number: scored?.evidence.includes("number"), exact }]
      : [];
  });
  if (found.length === 1) return { id: (found[0] as { id: string }).id };
  if (!found.length) return { reason: "No match" };
  for (const test of [
    (f: (typeof found)[number]) => f.exact,
    (f: (typeof found)[number]) => f.number,
  ]) {
    const narrowed = found.filter(test);
    if (narrowed.length === 1)
      return { id: (narrowed[0] as { id: string }).id };
  }
  return { reason: "More than one match" };
}

export type ImportRow = { line: number; name: string; reason: string };
export type PositionsImport = {
  matched: number;
  /** Kept as they are: the person or a Captain entered them after the last import. */
  newer: number;
  unmatched: number;
  invalid: number;
  /** The rows not imported, each with its reason. */
  rows: ImportRow[];
  imported: number;
};

/**
 * Reads the file, matches each row to a person and, unless `dryRun`, saves each ranking through the same
 * `saveRanking` the Positions modal uses (source import, a newer entry of a person kept). One transaction.
 */
export function importPositions(
  sql: Sql,
  csv: unknown,
  actorId: string,
  dryRun: boolean,
  now = Date.now(),
): PositionsImport {
  const parsed = parsePositionsCsv(csv);
  const lastImport =
    sql
      .exec<{ at: number | null }>(
        "SELECT MAX(at) AS at FROM team_audit WHERE subject = ?",
        POSITIONS_IMPORT,
      )
      .one().at ?? 0;
  const pool = sql
    .exec<Pool>(
      `SELECT people.id, people.name, people.number, members.name AS member
       FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
       WHERE people.merged_into IS NULL`,
    )
    .toArray();
  const result: PositionsImport = {
    matched: 0,
    newer: 0,
    unmatched: 0,
    invalid: 0,
    rows: [],
    imported: 0,
  };
  const seen = new Set<string>();
  const skip = (row: CsvRow, reason: string) =>
    result.rows.push({
      line: row.line,
      name: row.name || row.discord || "No name",
      reason,
    });
  for (const row of parsed) {
    if (!row.name && !row.discord) {
      result.invalid++;
      skip(row, "No name");
      continue;
    }
    let ranking: ReturnType<typeof validateRanking>;
    try {
      ranking = validateRanking(
        Object.fromEntries(POSITIONS.map((p) => [p, rankOf(row.cells[p])])),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      result.invalid++;
      skip(row, error.message);
      continue;
    }
    const found = match(pool, row);
    if ("reason" in found || seen.has(found.id)) {
      result.unmatched++;
      skip(row, "reason" in found ? found.reason : "Listed twice");
      continue;
    }
    seen.add(found.id);
    const saved = readRanking(sql, found.id);
    if (saved && saved.source !== "import" && saved.updatedAt > lastImport) {
      result.newer++;
      continue;
    }
    result.matched++;
    if (dryRun) continue;
    const same =
      saved?.source === "import" &&
      POSITIONS.every((p) => saved.ranking[p] === ranking[p]);
    if (
      !same &&
      saveRanking(sql, found.id, ranking, "import", actorId, now, lastImport)
    )
      result.imported++;
  }
  result.rows = result.rows.slice(0, LISTED);
  if (!dryRun)
    sql.exec(
      "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, NULL, ?, NULL, ?, ?, ?)",
      POSITIONS_IMPORT,
      JSON.stringify({
        imported: result.imported,
        newer: result.newer,
        unmatched: result.unmatched,
        invalid: result.invalid,
      }),
      actorId,
      now,
    );
  return result;
}
