import { spellingsOf } from "../people/facts";
import { normalizeName } from "../team/league/util";
import { type Person, tablesOf } from "./ids";
import { PLACES, type Role, rolesOf } from "./places";

type Sql = Pick<SqlStorage, "exec">;
type Store = { sql: Sql; kv: DurableObjectStorage["kv"] };

export type What = "id" | "phone" | "name" | "user name";
/** A row that names them: its key, all of it as text, and what each column says of them. */
export type Named = {
  row: Record<string, string>;
  values: Record<string, string | null>;
  hits: { column: string; what: What }[];
};
/** One thing that is left: a column of a row, or a stored key (then `table` is empty and `column` is the key). */
export type Left = {
  table: string;
  column: string;
  row: Record<string, string>;
  what: What;
};
/** Something others wrote in which the name stands: the operator settles it with the team. */
export type Text = Left & { team: string; at: number | null };
export type Proof = { left: Left[]; texts: Text[] };

const NOTHING_BEFORE = "(?<![\\p{L}\\p{N}\\p{M}])";
const NOTHING_AFTER = "(?![\\p{L}\\p{N}\\p{M}])";
/** Scripts that write words without a space between them. */
const UNSPACED =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;
const quoted = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** One spelling for a name wherever it stands: in plain text, or in JSON however deep. */
const loose = (text: string) =>
  text
    .replace(/\\+u([0-9a-f]{4})/gi, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    )
    .replace(/\\+[nrt]/g, " ")
    .replace(/\\/g, "")
    .replace(/\p{Cf}/gu, "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();

/** A lone letter or a number is no name to look for: it stands everywhere. */
const telling = (name: string) =>
  (name.match(/\p{L}/gu)?.length ?? 0) > 1 ||
  /\p{Extended_Pictographic}/u.test(name);

/** These names as whole names, the longest first. Reads a text that went through `loose`. */
function whole(names: readonly string[]) {
  const parts = [...new Set(names.map(loose))]
    .filter(telling)
    .sort((a, b) => b.length - a.length)
    .map((name) => {
      const letters = [...name];
      const before = UNSPACED.test(letters[0] ?? "") ? "" : NOTHING_BEFORE;
      const after = UNSPACED.test(letters.at(-1) ?? "") ? "" : NOTHING_AFTER;
      return `${before}${quoted(name)}${after}`;
    });
  return parts.length ? new RegExp(parts.join("|"), "gu") : undefined;
}

/** What stands in every spelling of a name, for the search in SQL: its longest unbroken run. */
function runs(name: string) {
  const forms = [name, name.normalize("NFC"), name.normalize("NFD")].map(
    (form) =>
      (form.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [form]).reduce((a, b) =>
        b.length > a.length ? b : a,
      ),
  );
  const escaped = forms.map((form) =>
    form.replace(
      /[^ -~]/g,
      (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  );
  return [...forms, ...escaped];
}

/** How a number is written: all of it, or its last group after whatever parts the groups. */
const numberNeedles = (phone: string, national: string) => [
  national,
  ...(phone === national ? [2, 3, 4] : [4]).flatMap((length) =>
    [" ", "-", ".", "\u00a0", "\u2011", "\u2013"].map(
      (between) => between + national.slice(-length),
    ),
  ),
];

/** What to look for, and the exact answer for one text. */
function searchFor(person: Person, others: readonly string[]) {
  const names = person.names.filter(telling);
  const userNames = person.userNames.filter(telling);
  const phones = person.phones.map((phone) => {
    const digits = phone.replace(/\D/g, "");
    const national = /^1\d{10}$/.test(digits) ? digits.slice(1) : digits;
    return { digits, national };
  });
  const ids = person.ids.map((id) =>
    /^\d+$/.test(id) ? `(?<!\\d)${id}(?!\\d)` : quoted(id),
  );
  const id = ids.length ? new RegExp(ids.join("|")) : undefined;
  const phone = phones.length
    ? new RegExp(
        phones
          .map(
            ({ national }) =>
              `(?<!\\d)1?${[...national].join("[\\s().\\-\\u2010-\\u2015]*")}(?!\\d)`,
          )
          .join("|"),
      )
    : undefined;
  // A typed sheet keeps a player without a number as `name:` and the name in small letters.
  const refsOf = (all: readonly string[]) =>
    all.flatMap((name) => {
      const plain = normalizeName(name);
      return plain ? [`name:${plain}`] : [];
    });
  const refs = [...new Set(refsOf(person.names))];
  const ref = refs.length
    ? new RegExp(`(?:${refs.map(quoted).join("|")})(?! ?[\\p{L}\\p{N}])`, "u")
    : undefined;
  const name = whole(names);
  const userName = whole(userNames);
  const mine = [...names, ...userNames].map(loose);
  // Somebody whose longer name holds this one is somebody else.
  const longer = whole(
    [...others, ...refsOf(others)].filter((other) => {
      const spelled = loose(other);
      return (
        !mine.includes(spelled) && mine.some((own) => spelled.includes(own))
      );
    }),
  );
  return {
    needles: JSON.stringify([
      ...new Set([
        ...person.ids,
        ...phones.flatMap((each) => numberNeedles(each.digits, each.national)),
        ...[...names, ...userNames].flatMap(runs),
        ...refs,
      ]),
    ]),
    says(text: string): What[] {
      const found: What[] = [];
      if (id?.test(text)) found.push("id");
      if (phone?.test(text)) found.push("phone");
      if (!name && !userName && !ref) return found;
      const spelled = loose(text);
      const own = longer ? spelled.replace(longer, "\u0000") : spelled;
      const has = (pattern: RegExp | undefined) =>
        pattern !== undefined && own.search(pattern) >= 0;
      if (has(name) || ref?.test(spelled)) found.push("name");
      if (has(userName)) found.push("user name");
      return found;
    },
  };
}

/** One condition out of many, in brackets of ten: a long row of OR is deeper than the store allows. */
const anyOf = (conditions: string[]) =>
  Array.from(
    { length: Math.ceil(conditions.length / 10) },
    (_, at) => `(${conditions.slice(at * 10, at * 10 + 10).join(" OR ")})`,
  ).join(" OR ");

/** Every text in a stored value, whatever it is made of. */
function* textsIn(value: unknown, seen = new Set<object>()): Generator<string> {
  if (value === null || value === undefined) return;
  if (typeof value !== "object") {
    yield String(value);
    return;
  }
  if (seen.has(value)) return;
  seen.add(value);
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    yield new TextDecoder().decode(value);
    return;
  }
  if (value instanceof RegExp) yield value.source;
  if (value instanceof Error) yield `${value.message} ${value.stack ?? ""}`;
  if (value instanceof Map || value instanceof Set)
    for (const inner of value) yield* textsIn(inner, seen);
  for (const [key, inner] of Object.entries(value)) {
    yield key;
    yield* textsIn(inner, seen);
  }
}

/** The names of everybody else, and whether one of them has exactly this person's name. */
function othersOf(sql: Sql, person: Person) {
  const tables = tablesOf(sql);
  const known = [
    ...[
      ...spellingsOf(sql, undefined, { teamOn: tables.has("league_players") }),
    ]
      .filter(([id]) => !person.people.includes(id))
      .flatMap(([, names]) => names),
    ...sql
      .exec<{ name: string }>(
        "SELECT name FROM members WHERE id NOT IN (SELECT value FROM json_each(?))",
        JSON.stringify(person.accounts),
      )
      .toArray()
      .map((row) => row.name),
  ];
  const mine = new Set(person.names.map(loose));
  const inLeague = tables.has("league_players")
    ? sql
        .exec<{ name: string }>("SELECT DISTINCT name FROM league_players")
        .toArray()
        .map((row) => row.name)
    : [];
  return {
    names: [...new Set([...known, ...inLeague])],
    namesake: known.some((name) => mine.has(loose(name))),
  };
}

/**
 * Finds a person in a store: `rows` in one table, `keys` among the stored keys, `says` in one text. The names of
 * everybody else are read once, so make it before the change and use it all the way through.
 */
export function searchStore({ sql, kv }: Store, person: Person) {
  const others = othersOf(sql, person);
  const { needles, says } = searchFor(person, others.names);
  return {
    /** Somebody else here has the same name, so the name alone says nothing about whose a row is. */
    namesake: others.namesake,
    says,
    /** The rows of a table that name them, in any column and of any type. */
    *rows(table: string): Generator<Named> {
      const columns = sql
        .exec<{ name: string; pk: number }>(
          "SELECT name, pk FROM pragma_table_info(?)",
          table,
        )
        .toArray();
      const names = columns.map((column) => `"${column.name}"`);
      const keys = columns.filter((column) => column.pk > 0);
      const found = sql.exec<Record<string, string | null>>(
        `WITH n(v) AS MATERIALIZED (SELECT value FROM json_each(?1))
         SELECT ${names.map((name) => `CAST(${name} AS TEXT) AS ${name}`).join(",")}
         FROM "${table}" AS t WHERE EXISTS (SELECT 1 FROM n WHERE ${anyOf(
           names.map((name) => `instr(t.${name},v)`),
         )})`,
        needles,
      );
      for (const values of found) {
        const hits = columns.flatMap(({ name }) => {
          const text = values[name];
          return text ? says(text).map((what) => ({ column: name, what })) : [];
        });
        if (hits.length)
          yield {
            row: Object.fromEntries(
              keys.map(({ name }) => [name, values[name] ?? ""]),
            ),
            values,
            hits,
          };
      }
    },
    /** The stored keys that name them, in the key itself or in its value. */
    *keys(): Generator<{ key: string; inKey: What[]; inValue: What[] }> {
      for (const [key, value] of kv.list()) {
        const inKey = says(key);
        const inValue = [
          ...new Set([...textsIn(value)].flatMap((text) => says(text))),
        ];
        if (inKey.length || inValue.length) yield { key, inKey, inValue };
      }
    },
  };
}
export type StoreSearch = ReturnType<typeof searchStore>;

/** The team and the day of something others wrote. */
function whereAndWhen(sql: Sql, values: Named["values"]) {
  const tables = tablesOf(sql);
  const one = (table: string, query: string, id: string | null | undefined) =>
    id && tables.has(table)
      ? sql.exec<Record<string, string | number | null>>(query, id).toArray()[0]
      : undefined;
  const game = one(
    "games",
    "SELECT team_id, starts_at FROM games WHERE id=?",
    values.game_id,
  );
  const session = one(
    "sessions",
    "SELECT json_extract(config,'$.startsAt') starts_at FROM sessions WHERE id=?",
    values.session_id ?? (values.config ? values.id : null),
  );
  const team = one(
    "teams",
    "SELECT name FROM teams WHERE id=?",
    values.team_id ?? (game ? String(game.team_id) : null),
  );
  const at =
    values.starts_at ??
    game?.starts_at ??
    session?.starts_at ??
    values.created_at ??
    values.set_at ??
    values.noted_at ??
    values.asked_at ??
    values.marked_at;
  return {
    team: team ? String(team.name) : "",
    at: at === null || at === undefined || at === "" ? null : Number(at),
  };
}

/** Whether a hit stands only in the one field of a JSON value that others wrote. */
function onlySaid(
  text: string,
  field: string,
  what: What,
  says: StoreSearch["says"],
) {
  try {
    const { [field]: _said, ...rest } = JSON.parse(text);
    return !says(JSON.stringify(rest)).includes(what);
  } catch {
    return false;
  }
}

/**
 * Everything in the store that still names them, and apart from it what others wrote. Changes nothing. An id counts
 * wherever it stands. `except` leaves out the table that keeps the ids until the steps outside are done.
 */
export function proofOf(
  store: Store,
  person: Person,
  {
    except = [],
    search = searchStore(store, person),
  }: { except?: readonly string[]; search?: StoreSearch } = {},
): Proof {
  const left: Left[] = [];
  const texts: Text[] = [];
  for (const table of tablesOf(store.sql)) {
    if (except.includes(table)) continue;
    const place = PLACES[table];
    const roles = new Map<string, Role>(place && rolesOf(place));
    for (const { row, values, hits } of search.rows(table))
      for (const { column, what } of hits) {
        const found = { table, column, row, what };
        const role = roles.get(column) ?? "plain";
        if (what === "id") {
          left.push(found);
          continue;
        }
        const field = role === "said" ? place?.said?.[column] : undefined;
        const written =
          role === "words" ||
          (field !== undefined &&
            onlySaid(values[column] ?? "", field, what, search.says));
        const kept =
          role === "stays" ||
          (what !== "phone" &&
            (role === "league" ||
              (role === "typed" && values.source === "league")));
        if (kept) continue;
        if (written || (what === "name" && search.namesake))
          texts.push({ ...found, ...whereAndWhen(store.sql, values) });
        else left.push(found);
      }
  }
  for (const { key, inKey, inValue } of search.keys())
    for (const what of new Set([...inKey, ...inValue]))
      if (what === "name" && search.namesake)
        texts.push({
          table: "",
          column: key,
          row: {},
          what,
          team: "",
          at: null,
        });
      else left.push({ table: "", column: key, row: {}, what });
  return { left, texts };
}
