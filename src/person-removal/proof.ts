import { spellingsOf } from "../people/facts";
import { LEFT } from "../team/coaching/forget";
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
/** Something to read and settle with the team. With `other` it is theirs or that person's, who has the same name. */
export type Text = Left & { team: string; at: number | null; other?: string };
export type Proof = { left: Left[]; texts: Text[] };

/** Theirs to change or delete, for the operator's list, or somebody else's business. */
export type Verdict = "theirs" | "list" | "nothing";
/** What stands around a text that says something of them. */
export type Where = {
  /** Whose ids are in the same row or object, theirs or those of somebody with the same name. */
  whose: "theirs" | "another" | "both" | "unknown";
  /** What its column is to the removal; none for one that is on no list. */
  role?: Role;
  /** The field of the object it stands in. */
  field?: string;
  /** It is the name of a field itself. */
  key?: boolean;
};

/** What stands where a name stood. */
export const SOMEONE = "Someone who left";

const NOTHING_BEFORE = "(?<![\\p{L}\\p{N}\\p{M}])";
const NOTHING_AFTER = "(?![\\p{L}\\p{N}\\p{M}])";
/** Scripts that write words without a space between them. */
const UNSPACED =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;
const quoted = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** One spelling for a name wherever it stands: in plain text, or in JSON however deep. */
const loose = (text: string) =>
  text
    .replace(/(?<!\\)\\+u([0-9a-f]{4})/gi, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    )
    .replace(/(?<!\\)\\+[nrt]/g, " ")
    .replace(/\\/g, "")
    .replace(/\p{Cf}/gu, "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();

/** A letter with every mark and part that can become one letter with it. */
const LETTER = /[\s\S][\p{M}\u1160-\u11ff\uff9e-\uffa0\uffc2-\uffdc]*/gu;

/** The spelling of `loose`, and for each unit of it the first and the last place in the text it comes from. */
function mapped(text: string) {
  let spelled = text;
  let from = Array.from({ length: text.length }, (_, at) => at);
  let to = from.map((at) => at + 1);
  const step = (pattern: RegExp, by: (found: string) => string) => {
    let next = "";
    const starts: number[] = [];
    const ends: number[] = [];
    let last = 0;
    const keep = (until: number) => {
      next += spelled.slice(last, until);
      for (; last < until; last++) {
        starts.push(from[last] ?? 0);
        ends.push(to[last] ?? 0);
      }
    };
    for (const found of spelled.matchAll(pattern)) {
      keep(found.index);
      last += found[0].length;
      const put = by(found[0]);
      next += put;
      for (let unit = 0; unit < put.length; unit++) {
        starts.push(from[found.index] ?? 0);
        ends.push(to[last - 1] ?? 0);
      }
    }
    keep(spelled.length);
    [spelled, from, to] = [next, starts, ends];
  };
  step(/(?<!\\)\\+u[0-9a-f]{4}/gi, (found) =>
    String.fromCharCode(Number.parseInt(found.slice(-4), 16)),
  );
  step(/(?<!\\)\\+[nrt]/g, () => " ");
  // An escape sign belongs to the sign after it.
  step(/(?<!\\)\\+[^\\\p{L}\p{N}\s]/gu, (found) => found.replace(/\\/g, ""));
  step(/\\/g, () => "");
  step(/\p{Cf}/gu, () => "");
  step(LETTER, (found) => found.normalize("NFKC"));
  step(/\s+/g, () => " ");
  step(/^ | $/g, () => "");
  return { spelled, from, to };
}

/** A lone letter or a number is no name to look for: it stands everywhere. */
const telling = (name: string) =>
  (name.match(/\p{L}/gu)?.length ?? 0) > 1 ||
  /\p{Extended_Pictographic}/u.test(name);

/** A single word can be an ordinary one: "Goalie", "Kings", "slots". */
const several = (name: string) =>
  loose(name)
    .split(" ")
    .filter((word) => /\p{L}/u.test(word)).length > 1;
/** Fields that hold a name, and those of them that hold nothing but the name of a person. */
const NAME_FIELD = /(?:names?|who|people|person|players?)$/i;
const PERSON_FIELD = /(?:person|player|user|member|display|sheet)_?name$/i;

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
function searchFor(
  person: Person,
  others: readonly string[],
  namesake?: string,
) {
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
  const id = ids.length ? new RegExp(ids.join("|"), "g") : undefined;
  const phone = phones.length
    ? new RegExp(
        phones
          .map(
            ({ national }) =>
              `(?<!\\d)1?${[...national].join("[\\s().\\-\\u2010-\\u2015]*")}(?!\\d)`,
          )
          .join("|"),
        "g",
      )
    : undefined;
  // A typed sheet keeps a player without a number as `name:` and the name in small letters.
  const refsOf = (all: readonly string[]) =>
    all.flatMap((name) => {
      const plain = normalizeName(name);
      return plain ? [`name:${plain}`] : [];
    });
  const refs = [...new Set(refsOf(person.names))];
  const refPattern = (some: readonly string[]) =>
    some.length
      ? new RegExp(
          `(?:${some.map(quoted).join("|")})(?! ?[\\p{L}\\p{N}])`,
          "gu",
        )
      : undefined;
  const ref = refPattern(refs);
  const name = whole(names);
  const userName = whole(userNames);
  const mine = [...names, ...userNames].map(loose);
  // Somebody whose longer name holds this one is somebody else.
  const around = [...others, ...refsOf(others)].filter((other) => {
    const spelled = loose(other);
    return !mine.includes(spelled) && mine.some((own) => spelled.includes(own));
  });
  const longer = whole(around);
  const anyName = whole([...names, ...around]);
  const has = (pattern: RegExp | undefined, text: string) =>
    pattern !== undefined && text.search(pattern) >= 0;
  const apart = (spelled: string) =>
    longer ? spelled.replace(longer, "\u0000") : spelled;
  const every = { own: new Set(names.map(loose)), name, ref };
  const full = {
    own: new Set(names.filter(several).map(loose)),
    name: whole(names.filter(several)),
    ref: refPattern(refs.filter(several)),
  };
  /** Which of their names count in this place. */
  const counted = (text: string, { whose, role, field, key }: Where) => {
    if (key || whose === "another") return;
    const spelled = loose(text);
    const word = every.own.has(spelled) && !several(spelled);
    if (whose !== "unknown") {
      // A word that is all of a value can be a setting, also beside an id.
      const setting =
        field === undefined
          ? role === "gone" || role === "naming"
          : !NAME_FIELD.test(field);
      return word && setting ? undefined : every;
    }
    if (namesake !== undefined) return;
    const meant =
      field === undefined ? role === "typed" : PERSON_FIELD.test(field);
    return (word && meant) || refs.includes(spelled) ? every : full;
  };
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
      if (has(id, text)) found.push("id");
      if (has(phone, text)) found.push("phone");
      if (!name && !userName && !ref) return found;
      const spelled = loose(text);
      const rest = apart(spelled);
      if (has(name, rest) || has(ref, spelled)) found.push("name");
      if (has(userName, rest)) found.push("user name");
      return found;
    },
    /**
     * What a text that says `what` of them is. A name is theirs beside one of their ids, alone in a place for a
     * person's name, or when it has two words or more; with a namesake here only the ids tell.
     */
    decide(what: What, text: string, where: Where): Verdict {
      const { role, whose } = where;
      if (what === "id") return "theirs";
      if (role === "stays") return "nothing";
      if (what === "phone") return "theirs";
      if (role === "plain" || role === "league") return "nothing";
      if (what === "user name") return "list";
      if (whose === "another") return "nothing";
      const names = counted(text, where);
      const spelled = loose(text);
      return has(names?.name, apart(spelled)) || has(names?.ref, spelled)
        ? "theirs"
        : "list";
    },
    /** One plain text without their ids and number, and without those of their names that count there. */
    without(text: string, where: Where): string {
      let rest = text;
      if (id) rest = rest.replace(id, LEFT);
      if (phone) rest = rest.replace(phone, "");
      const names = counted(text, where);
      if (!names) return rest;
      const { spelled, from, to } = mapped(rest);
      const cuts = [
        ...[...(names.ref ? spelled.matchAll(names.ref) : [])].map((found) => ({
          found,
          by: `name:${LEFT}`,
        })),
        // A longer name which holds this one is found first, and stays.
        ...[...(anyName ? spelled.matchAll(anyName) : [])]
          .filter(([found]) => names.own.has(found))
          .map((found) => ({ found, by: SOMEONE })),
      ].sort((a, b) => a.found.index - b.found.index);
      let next = "";
      let last = 0;
      for (const { found, by } of cuts) {
        const start = from[found.index] ?? 0;
        if (start < last) continue;
        next += rest.slice(last, start) + by;
        last = to[found.index + found[0].length - 1] ?? rest.length;
      }
      return next + rest.slice(last);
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

/** What a text holds when it is JSON. */
export function jsonIn(text: string): unknown {
  if (!/^\s*[[{]/.test(text)) return;
  try {
    return JSON.parse(text);
  } catch {
    // Plain text that begins with a bracket.
  }
}

/** The names of everybody else, and who of them has exactly this person's name. */
function othersOf(sql: Sql, person: Person) {
  const tables = tablesOf(sql);
  const known = [
    ...[
      ...spellingsOf(sql, undefined, { teamOn: tables.has("league_players") }),
    ]
      .filter(([id]) => !person.people.includes(id))
      .flatMap(([id, names]) => names.map((name) => ({ id, name }))),
    ...sql
      .exec<{ id: string; name: string }>(
        "SELECT id, name FROM members WHERE id NOT IN (SELECT value FROM json_each(?))",
        JSON.stringify(person.accounts),
      )
      .toArray(),
  ];
  const mine = new Set(person.names.map(loose));
  const same = known.filter(({ name }) => mine.has(loose(name)));
  const sameIds = JSON.stringify(same.map(({ id }) => id));
  const inLeague = tables.has("league_players")
    ? sql
        .exec<{ name: string }>("SELECT DISTINCT name FROM league_players")
        .toArray()
        .map((row) => row.name)
    : [];
  return {
    names: [...new Set([...known.map(({ name }) => name), ...inLeague])],
    namesake: same[0]?.name,
    /** The records and accounts of those. */
    namesakes: [
      ...same.map(({ id }) => id),
      ...sql
        .exec<{ id: string }>(
          `SELECT discord_id id FROM profiles WHERE person_id IN (SELECT value FROM json_each(?1))
           UNION SELECT person_id FROM profiles WHERE discord_id IN (SELECT value FROM json_each(?1))`,
          sameIds,
        )
        .toArray()
        .map(({ id }) => id),
    ],
  };
}

/**
 * Finds a person in a store: `rows` in one table, `keys` among the stored keys, `says` in one text. The names of
 * everybody else are read once, so make it before the change and use it all the way through.
 */
export function searchStore({ sql, kv }: Store, person: Person) {
  const others = othersOf(sql, person);
  const { needles, says, decide, without } = searchFor(
    person,
    others.names,
    others.namesake,
  );
  const same = searchFor(
    { ...person, ids: others.namesakes, names: [], userNames: [], phones: [] },
    [],
  );
  /** Whose a name in this text is, by the ids beside it. */
  const whose = (text: string): Where["whose"] => {
    const theirs = says(text).includes("id");
    const another = same.says(text).includes("id");
    return theirs && another
      ? "both"
      : theirs
        ? "theirs"
        : another
          ? "another"
          : "unknown";
  };
  /** The place inside this object: its own ids tell, and without any those around it. */
  const within = (value: object, where: Where): Where => {
    const own = whose([...textsIn(value)].join("\n"));
    return own === "unknown" ? where : { ...where, whose: own };
  };
  /** Every text in a value with its place, also in JSON inside a text. */
  function* pieces(
    value: unknown,
    where: Where,
    seen = new Set<object>(),
  ): Generator<[text: string, where: Where]> {
    if (typeof value === "string") {
      const inner = jsonIn(value);
      if (inner === undefined) yield [value, where];
      else yield* pieces(inner, where, seen);
      return;
    }
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value) || value instanceof Set)
      for (const one of value) yield* pieces(one, where, seen);
    else if (
      value instanceof Map ||
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      const at = within(value, where);
      for (const [key, one] of value instanceof Map
        ? value
        : Object.entries(value)) {
        if (typeof key === "string") yield [key, { ...at, key: true }];
        else yield* pieces(key, at, seen);
        yield* pieces(one, { ...at, field: String(key) }, seen);
      }
    } else for (const text of textsIn(value)) yield [text, where];
  }
  return {
    /** Somebody else here with the same name: the name alone then says nothing about whose a row is. */
    namesake: others.namesake,
    says,
    whose,
    within,
    decide,
    without,
    /** The same answer for a whole value, piece by piece: theirs when one piece is. */
    judge(what: What, value: unknown, where: Where): Verdict {
      if (what !== "name") return decide(what, "", where);
      const found = new Set<Verdict>();
      for (const [text, at] of pieces(value, where))
        if (says(text).includes(what)) found.add(decide(what, text, at));
      if (!found.size) return decide(what, "", where);
      return (
        (["theirs", "list"] as const).find((one) => found.has(one)) ?? "nothing"
      );
    },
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
    *keys(): Generator<{
      key: string;
      value: unknown;
      inKey: What[];
      inValue: What[];
      /** Both as one text. */
      text: string;
    }> {
      for (const [key, value] of kv.list()) {
        const inKey = says(key);
        const texts = [...textsIn(value)];
        const inValue = [...new Set(texts.flatMap((text) => says(text)))];
        if (inKey.length || inValue.length)
          yield {
            key,
            value,
            inKey,
            inValue,
            text: [key, ...texts].join("\n"),
          };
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

/** Everything Sharpen wrote in a row, to see by the ids in it whose a name is. */
export const ownWords = (
  values: Named["values"],
  roles: ReadonlyMap<string, Role>,
) =>
  Object.entries(values)
    .filter(([column]) => roles.get(column) !== "words")
    .map(([, value]) => value ?? "")
    .join("\n");

/** The role of a column in this row: the league's own rows are the league's to publish. */
export const roleIn = (
  values: Named["values"],
  roles: ReadonlyMap<string, Role>,
  column: string,
) => {
  const role = roles.get(column);
  return role === "typed" && values.source === "league" ? "league" : role;
};

/** A JSON value without the one field that others wrote. */
function unsaid(text: string, field: string) {
  try {
    const { [field]: _said, ...rest } = JSON.parse(text);
    return JSON.stringify(rest);
  } catch {
    return text;
  }
}

/**
 * Everything in the store that still names them, and apart from it what is for somebody to read: what others wrote,
 * a word that may be an ordinary one, and a name that somebody else here has too. Changes nothing.
 * `except` leaves out the table that keeps the ids until the steps outside are done.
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
  const other = search.namesake === undefined ? {} : { other: search.namesake };
  for (const table of tablesOf(store.sql)) {
    if (except.includes(table)) continue;
    const place = PLACES[table];
    const roles = new Map<string, Role>(place && rolesOf(place));
    for (const { row, values, hits } of search.rows(table)) {
      const whose = search.whose(ownWords(values, roles));
      for (const { column, what } of hits) {
        const found = { table, column, row, what };
        const role = roleIn(values, roles, column);
        const text = values[column] ?? "";
        const field = role === "said" ? place?.said?.[column] : undefined;
        const own = field === undefined ? text : unsaid(text, field);
        if (role === "words" || !search.says(own).includes(what)) {
          texts.push({ ...found, ...whereAndWhen(store.sql, values) });
          continue;
        }
        const verdict = search.judge(what, own, { whose, role });
        if (verdict === "theirs") left.push(found);
        else if (verdict === "list")
          texts.push({
            ...found,
            ...whereAndWhen(store.sql, values),
            ...(what === "name" ? other : {}),
          });
      }
    }
  }
  for (const { key, value, inKey, inValue, text } of search.keys())
    for (const what of new Set([...inKey, ...inValue])) {
      const found = { table: "", column: key, row: {}, what };
      const verdicts = [
        ...(inKey.includes(what)
          ? [search.decide(what, key, { whose: search.whose(key) })]
          : []),
        ...(inValue.includes(what)
          ? [search.judge(what, value, { whose: search.whose(text) })]
          : []),
      ];
      if (verdicts.includes("theirs")) left.push(found);
      else if (verdicts.includes("list"))
        texts.push({
          ...found,
          team: "",
          at: null,
          ...(what === "name" ? other : {}),
        });
    }
  return { left, texts };
}
