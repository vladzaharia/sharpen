import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { type Person, personOf, tablesOf } from "../src/person-removal/ids";
import { findAnyone, lookAt } from "../src/person-removal/look";
import { PLACES, rolesOf } from "../src/person-removal/places";
import {
  proofOf,
  searchStore,
  type Verdict,
  type Where,
} from "../src/person-removal/proof";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

type Storage = DurableObjectStorage;
const ACCOUNT = "310000000000000001";
const OTHER = "310000000000000002";
const NAME = 'Shane "Rocket" O\'Shore, Jr.';
const HEBREW = "\u200fשיין שור\u200f";
const PHONE = "+14155550123";
const ROLES = {
  captainRoleId: "role-c",
  alternateRoleId: "role-a",
  administratorRoleIds: ["role-admin"],
};

const store = <T>(run: (storage: Storage) => T | Promise<T>) =>
  runInDurableObject(
    namespace().getByName(crypto.randomUUID()),
    async (_instance, state) => {
      await state.storage.deleteAll();
      return run(state.storage);
    },
  );
const withEverything = (storage: Storage) => {
  runMigrations(storage, CORE_MIGRATIONS);
  runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
  runMigrations(storage, STICK_PUCK_MIGRATIONS, "stick-puck");
};
/** One person with an account, a phone and a team; somebody else beside them. */
const club = (storage: Storage, name = NAME, other = "Reilly") => {
  withEverything(storage);
  const { sql } = storage;
  sql.exec("INSERT INTO teams (id,name) VALUES ('blue','Letterkenny')");
  for (const [id, account, called] of [
    ["them", ACCOUNT, name],
    ["other", OTHER, other],
  ]) {
    sql.exec(
      "INSERT INTO people (id,name,number,team_id) VALUES (?,?,'9','blue')",
      id,
      called,
    );
    sql.exec(
      "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,'[]')",
      account,
      id,
    );
  }
  sql.exec(
    "INSERT INTO person_phones (person_id,phone,set_by,set_at) VALUES ('them',?,'x',1)",
    PHONE,
  );
};
const game = (sql: SqlStorage, id: string, startsAt: number) =>
  sql.exec(
    `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,source,created_at,updated_at)
     VALUES (?,'blue',?,?,'America/Los_Angeles','2030-01-01','19:00','manual',1,1)`,
    id,
    startsAt,
    startsAt + 1,
  );
const known = (sql: SqlStorage, id = "them", userNames: string[] = []) => {
  const person = personOf(sql, id, userNames);
  if (!person) throw new Error("Nobody");
  return person;
};
/** What one text says of somebody. */
const says = (storage: Storage, person: Person, text: string) =>
  searchStore(storage, person).says(text);

it("finds an id in every column of every table, and a name wherever it has to be gone", async () => {
  const tables = await store((storage) => {
    withEverything(storage);
    return [...tablesOf(storage.sql)].map((table) => ({
      table,
      columns: storage.sql
        .exec<{ name: string; type: string }>(
          "SELECT name,type FROM pragma_table_info(?)",
          table,
        )
        .toArray(),
    }));
  });
  const person: Person = {
    people: ["them"],
    accounts: [ACCOUNT],
    ids: ["them", ACCOUNT],
    names: [NAME],
    userNames: [],
    phones: [PHONE],
  };
  // The same tables and columns without their rules, so that each column can hold anything.
  const found = await store((storage) => {
    for (const { table, columns } of tables)
      storage.sql.exec(
        `CREATE TABLE "${table}" (${columns.map((c) => `"${c.name}" ${c.type}`).join(",")})`,
      );
    const search = searchStore(storage, person);
    for (const { table, columns } of tables)
      storage.sql.exec(
        `INSERT INTO "${table}" SELECT ${columns
          .map((c) => (c.type === "BLOB" ? "CAST(?1 AS BLOB)" : "?1"))
          .join(",")}`,
        JSON.stringify({ at: [`x:${ACCOUNT}:y`, NAME] }),
      );
    return proofOf(storage, person, { search });
  });
  const all = tables.flatMap(({ table, columns }) =>
    columns.map((column) => `${table}.${column.name}`),
  );
  const at = (what: string, list: typeof found.left) =>
    list
      .filter((each) => each.what === what)
      .map((each) => `${each.table}.${each.column}`)
      .sort();
  const having = (...roles: string[]) =>
    Object.entries(PLACES)
      .flatMap(([table, place]) =>
        rolesOf(place)
          .filter(([, role]) => roles.includes(role))
          .map(([column]) => `${table}.${column}`),
      )
      .sort();
  const written = having("words");
  expect(at("id", found.texts)).toEqual(written);
  expect(at("id", found.left)).toEqual(
    all.filter((column) => !written.includes(column)).sort(),
  );
  expect(at("name", found.texts)).toEqual(written);
  const allowed = having("words", "league", "stays", "plain");
  expect(at("name", found.left)).toEqual(
    all.filter((column) => !allowed.includes(column)).sort(),
  );
});

it("finds an id kept as a number, and none inside a longer number", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    sql.exec("CREATE TABLE later (id INTEGER PRIMARY KEY, who INTEGER)");
    sql.exec(`INSERT INTO later VALUES (1,${ACCOUNT}),(2,${ACCOUNT}7)`);
    expect(
      proofOf(storage, known(sql)).left.filter((l) => l.table === "later"),
    ).toEqual([
      { table: "later", column: "who", row: { id: "1" }, what: "id" },
    ]);
  });
});

it("knows a name in every way it is written down, and only the whole name", async () => {
  await store((storage) => {
    club(storage);
    const person = known(storage.sql);
    const once = JSON.stringify({ text: `Out: ${NAME} (sick)` });
    for (const text of [
      `${NAME}'s ring`,
      once,
      JSON.stringify({ response: once }),
      JSON.stringify([JSON.stringify({ response: once })]),
      `\u2068${NAME}\u2069`,
      'Shane  \\"Rocket\\" O\\u0027Shore, Jr.',
      "name:shane rocket o shore jr",
    ])
      expect(says(storage, person, text), text).toEqual(["name"]);
    for (const text of ["Shane", "Shane O'Shore, Jr.", `${NAME}x`, `A${NAME}`])
      expect(says(storage, person, text), text).toEqual([]);

    const called = (...names: string[]) => ({ ...person, names });
    expect(says(storage, called(HEBREW), "עם שיין שור, מחר")).toEqual(["name"]);
    expect(says(storage, called("שיין שור"), `"${HEBREW}"`)).toEqual(["name"]);
    expect(says(storage, called("Zoé Roy"), "Zoe\u0301 Roy")).toEqual(["name"]);
    expect(says(storage, called("Zoé Roy"), '"Zo\\u00e9 Roy"')).toEqual([
      "name",
    ]);
    expect(says(storage, called("王小明"), "今天王小明不來")).toEqual(["name"]);
    // A lone letter and a number stand everywhere.
    expect(says(storage, called("J", "17"), '{"J":17}')).toEqual([]);
  });
});

it("finds the rows for each of those spellings in the store too", async () => {
  await store((storage) => {
    club(storage, "Zoé Roy");
    const { sql } = storage;
    sql.exec("CREATE TABLE later (id INTEGER PRIMARY KEY, body)");
    const written = [
      "Zoé Roy",
      "Zoe\u0301 Roy",
      '{"a":"Zo\\u00e9 Roy"}',
      "name:zoe roy",
      "\u200fZoé Roy\u200f",
      "zoeroy",
      "(415) 555-0123",
      "415.555.0123",
      "4155550123",
      "+1 415 555 0123",
      "415\u2013555\u20130123",
    ];
    for (const text of [...written, "14155550123456", "555-0123", "Zoé"])
      sql.exec("INSERT INTO later (body) VALUES (?)", text);
    sql.exec(
      "INSERT INTO later (body) VALUES (?)",
      new TextEncoder().encode("\u0001 Zoé Roy").buffer,
    );
    const { left, texts } = proofOf(storage, known(sql, "them", ["zoeroy"]));
    const later = (list: typeof left) =>
      list
        .filter((each) => each.table === "later")
        .map((each) => `${each.row.id} ${each.what}`);
    expect(later(left)).toEqual([
      ...written.flatMap((_, at) =>
        at === 5 ? [] : [`${at + 1} ${at > 5 ? "phone" : "name"}`],
      ),
      "15 name",
    ]);
    // A user name can be an ordinary word: it is listed and stops nothing.
    expect(later(texts)).toEqual(["6 user name"]);
  });
});

it("does not take somebody with a longer name for them", async () => {
  await store((storage) => {
    club(storage, "Shane", "Shane Two");
    const person = known(storage.sql);
    expect(says(storage, person, "Shane Two scored")).toEqual([]);
    expect(says(storage, person, "name:shane two")).toEqual([]);
    expect(says(storage, person, "Shane Two and Shane")).toEqual(["name"]);
  });
});

it("tells two people with one name apart by the ids beside it, and lists the rest with the other's name", async () => {
  await store((storage) => {
    club(storage, "Shane", "Shane");
    const { sql } = storage;
    sql.exec("INSERT INTO mutations (id,result) VALUES ('a','For Shane')");
    sql.exec("INSERT INTO mutations (id,result) VALUES ('b',?)", ACCOUNT);
    for (const [id, who] of [
      ["c", OTHER],
      ["d", ACCOUNT],
    ])
      sql.exec(
        "INSERT INTO mutations (id,result) VALUES (?,?)",
        id,
        JSON.stringify({ user: who, name: "Shane" }),
      );
    storage.kv.put("later", ["Shane"]);
    const { left, texts } = proofOf(storage, known(sql));
    const receipts = (list: typeof left) =>
      list
        .filter((each) => each.table === "mutations")
        .map((each) => each.row.id);
    expect(receipts(left)).toEqual(["b", "d", "d"]);
    expect(receipts(texts)).toEqual(["a"]);
    expect(texts.map((each) => each.other)).toEqual(["Shane", "Shane"]);
    expect(texts.map((each) => each.column)).toContain("later");
  });
});

it("decides for each place whether a name there is theirs", async () => {
  const beside = { whose: "theirs" } as const;
  const none = { whose: "unknown" } as const;
  const cases: [
    name: string,
    value: unknown,
    where: Where,
    verdict: Verdict,
    other?: string,
  ][] = [
    // One word that may be an ordinary one.
    ["Goalie", "You are In. Goalie: Reilly", none, "list"],
    ["Goalie", { title: "Goalie", user: OTHER }, none, "list"],
    ["Goalie", "Goalie", none, "list"],
    ["Goalie", "Goalie", { ...none, role: "typed" }, "theirs"],
    ["Goalie", "name:goalie", none, "theirs"],
    ["Goalie", { had: [{ player_name: "Goalie" }] }, none, "theirs"],
    ["Goalie", { player_name: "Goalie on Friday" }, none, "list"],
    ["Goalie", "Goalie is Out", beside, "theirs"],
    ["Goalie", { user: ACCOUNT, name: "Goalie" }, none, "theirs"],
    ["Goalie", { user: ACCOUNT, say: "Out: Goalie" }, none, "theirs"],
    ["Goalie", [{ user: ACCOUNT }, { say: "Goalie: Reilly" }], none, "list"],
    ["slots", { slots: 4 }, none, "list"],
    ["slots", { slots: 4, creatorId: ACCOUNT }, beside, "list"],
    ["slots", { kind: "slots", creatorId: ACCOUNT }, beside, "list"],
    ["slots", "slots", { ...beside, role: "gone" }, "list"],
    ["Kings", { name: "Kings Hockey Club" }, none, "list"],
    ["Kings", { name: "Kings" }, none, "list"],
    ["manual", "manual", { ...none, role: "plain" }, "nothing"],
    ["manual", "manual", { ...beside, role: "plain" }, "nothing"],
    ["manual", "manual", { ...none, role: "league" }, "nothing"],
    // Two words count by themselves, but not as the name of a field.
    ["Jonesy Two", "Goalie: Jonesy Two", none, "theirs"],
    ["Jonesy Two", "Jonesy Two", { ...beside, role: "plain" }, "nothing"],
    ["Jonesy Two", { "Jonesy Two": 1 }, beside, "list"],
    [NAME, `Added ${NAME}, and Reilly`, none, "theirs"],
    [NAME, JSON.stringify({ say: JSON.stringify([NAME]) }), none, "theirs"],
    [HEBREW, "עם שיין שור, מחר", none, "theirs"],
    ["\u200fשיין\u200f", "עם שיין, מחר", none, "list"],
    ["\u200fשיין\u200f", "עם שיין, מחר", beside, "theirs"],
    // Somebody else with the same name: only the ids tell.
    ["Jonesy Two", "For Jonesy Two", none, "list", "Jonesy Two"],
    ["Jonesy Two", { player_name: "Jonesy Two" }, none, "list", "Jonesy Two"],
    ["Shane", { user: ACCOUNT, name: "Shane" }, none, "theirs", "Shane"],
    ["Shane", { user: OTHER, name: "Shane" }, beside, "nothing", "Shane"],
    ["Shane", "Shane", { whose: "another" }, "nothing", "Shane"],
    ["Shane", "For Shane", { whose: "both" }, "theirs", "Shane"],
  ];
  await store((storage) => {
    withEverything(storage);
    const { sql } = storage;
    sql.exec("INSERT INTO people (id,name) VALUES ('them',''),('other','')");
    sql.exec(
      "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,'them','[]'),(?,'other','[]')",
      ACCOUNT,
      OTHER,
    );
    for (const [name, value, where, verdict, other = "Reilly"] of cases) {
      sql.exec("UPDATE people SET name=? WHERE id='them'", name);
      sql.exec("UPDATE people SET name=? WHERE id='other'", other);
      const search = searchStore(storage, known(sql));
      expect(
        search.judge("name", value, where),
        JSON.stringify([name, value, where, other]),
      ).toBe(verdict);
    }
  });
});

it("takes a name out of a text and leaves every other letter of it", async () => {
  const cases: [name: string, text: string, left: string][] = [
    [
      NAME,
      `${NAME} is In\n\\[Free skates\\](https://rink.example) is  Out\nHollow ½`,
      "Someone who left is In\n\\[Free skates\\](https://rink.example) is  Out\nHollow ½",
    ],
    [NAME, `ﬁrst\t${NAME}\r\n`, "ﬁrst\tSomeone who left\r\n"],
    [
      NAME,
      '{"a":"\\u00bd Shane  \\"Rocket\\" O\\u0027Shore, Jr.\\n\\u00bd"',
      '{"a":"\\u00bd Someone who left\\n\\u00bd"',
    ],
    ['"Rocket" Shane', '{"a":"\\"Rocket\\" Shane"', '{"a":"Someone who left"'],
    [
      NAME,
      `½ ${NAME}, ${NAME}; ${NAME}y`,
      `½ Someone who left, Someone who left; ${NAME}y`,
    ],
    [NAME, "½ name:shane rocket o shore jr, ½", "½ name:gone, ½"],
    [
      "Zoé Roy",
      "e\u0301 Zoe\u0301\nRoy e\u0301",
      "e\u0301 Someone who left e\u0301",
    ],
    [
      "Zoé Roy",
      `½ Zoé Roy <@${ACCOUNT}> ${PHONE}`,
      "½ Someone who left <@gone> +",
    ],
    [HEBREW, `½ עם ${HEBREW}, מחר`, "½ עם \u200fSomeone who left\u200f, מחר"],
    ["가나 다라", "½ \u1100\u1161\u1102\u1161 다라 ½", "½ Someone who left ½"],
    [
      "Shane Two",
      "½ Shane Two Three, Shane Two",
      "½ Shane Two Three, Someone who left",
    ],
  ];
  await store((storage) => {
    club(storage, NAME, "Shane Two Three");
    const person = known(storage.sql);
    for (const [name, text, left] of cases) {
      const search = searchStore(storage, { ...person, names: [name] });
      const without = search.without(text, { whose: "unknown" });
      expect(without, text).toBe(left);
      expect(search.says(without), text).toEqual([]);
    }
  });
});

it("reads a name beside a long run of escape signs as beside one", async () => {
  await store((storage) => {
    club(storage);
    const person = known(storage.sql);
    const search = searchStore(storage, { ...person, names: ["Zoé Roy"] });
    const run = "\\".repeat(2000);
    for (const [text, left] of [
      [`${run} Zoé Roy`, `${run} Someone who left`],
      [`½${run}nZoé Roy${run}`, `½${run}nSomeone who left${run}`],
      [`${run}Zo${run}u00e9 Roy, ½`, `${run}Someone who left, ½`],
    ] as const) {
      expect(search.says(text)).toEqual(["name"]);
      expect(search.without(text, { whose: "unknown" })).toBe(left);
    }
  });
});

it("tells what others wrote from what was written about them", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    game(sql, "g", 5_000);
    sql.exec("INSERT INTO film_notes (game_id,note) VALUES ('g',?)", NAME);
    const session = (id: string, config: object) =>
      sql.exec(
        "INSERT INTO sessions (id,config) VALUES (?,?)",
        id,
        JSON.stringify({ startsAt: 7_000, ...config }),
      );
    session("said", { description: `Ask ${NAME}` });
    session("had", { had: [{ player_name: NAME }] });
    session("both", { description: NAME, had: [{ player_name: NAME }] });
    session("told", { description: `Ask <@${ACCOUNT}>` });
    for (const [game, source] of [
      ["1", "league"],
      ["2", "upload"],
    ])
      sql.exec(
        `INSERT INTO game_goals (provider,league_ref,game_ref,seq,league_team_ref,period,clock,scorer_ref,source)
         VALUES ('x','1',?,1,'1','1','1:00','name:shane rocket o shore jr',?)`,
        game,
        source,
      );
    const { left, texts } = proofOf(storage, known(sql));
    const of = (list: typeof left, table: string) =>
      list
        .filter((each) => each.table === table)
        .map((each) => each.row.id ?? each.row.game_ref);
    expect(of(left, "sessions").sort()).toEqual(["both", "had"]);
    expect(of(left, "game_goals")).toEqual(["2"]);
    expect(texts).toEqual([
      {
        table: "film_notes",
        column: "note",
        row: { game_id: "g" },
        what: "name",
        team: "Letterkenny",
        at: 5_000,
      },
      {
        table: "sessions",
        column: "config",
        row: { id: "said" },
        what: "name",
        team: "",
        at: 7_000,
      },
      {
        table: "sessions",
        column: "config",
        row: { id: "told" },
        what: "id",
        team: "",
        at: 7_000,
      },
    ]);
  });
});

it("reads stored keys and values, however they are nested", async () => {
  await store((storage) => {
    club(storage);
    const { kv, sql } = storage;
    kv.put(`here:g:${ACCOUNT}`, 1);
    kv.put("map", new Map([["a", new Map([["b", new Set(["them"])]])]]));
    kv.put("map-key", new Map([[{ who: BigInt(ACCOUNT) }, 1]]));
    kv.put("object-key", { list: [{ [ACCOUNT]: true }] });
    kv.put("bytes", new TextEncoder().encode(`call 415 555-0123`));
    kv.put("name", { rows: [{ text: NAME }] });
    const circle: Record<string, unknown> = { other: OTHER };
    circle.self = circle;
    kv.put("nobody", circle);
    kv.put("longer", `${ACCOUNT}9`);
    const found = proofOf(storage, known(sql)).left.filter((l) => !l.table);
    expect(found.map((each) => `${each.column} ${each.what}`).sort()).toEqual([
      "bytes phone",
      `here:g:${ACCOUNT} id`,
      "map id",
      "map-key id",
      "name name",
      "object-key id",
    ]);
  });
});

it("gathers every id and name of a person joined twice, and not of a join that was undone", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    sql.exec("INSERT INTO people (id,name) VALUES ('back','Undone')");
    for (const [id, into, name] of [
      ["one", "them", "Shoresy"],
      ["two", "one", "Shore"],
    ])
      sql.exec(
        "INSERT INTO people (id,name,merged_into) VALUES (?,?,?)",
        id,
        name,
        into,
      );
    sql.exec(
      `INSERT INTO player_merges (from_person,to_person,discord_id,actor_id,at,fields,moved,dropped,undone_at)
       VALUES ('one','them','310000000000000003','x',1,'{}','{}','{}',NULL),
         ('back','them','310000000000000004','x',1,'{}','{}','{}',2)`,
    );
    sql.exec(
      "INSERT INTO members (id,name) VALUES (?,'Shoresy69'),('310000000000000009','Visitor')",
      ACCOUNT,
    );
    for (const id of ["them", "two", ACCOUNT]) {
      const person = known(sql, id);
      expect(person.people.sort()).toEqual(["one", "them", "two"]);
      expect(person.accounts.sort()).toEqual([ACCOUNT, "310000000000000003"]);
      expect(person.names.sort()).toEqual(
        [NAME, "Shore", "Shoresy", "Shoresy69"].sort(),
      );
      expect(person.phones).toEqual([PHONE]);
    }
    expect(personOf(sql, "nobody")).toBeUndefined();
    expect(findAnyone(storage, "310000000000000009")).toMatchObject([
      { id: "310000000000000009", name: "Visitor" },
    ]);
    expect(findAnyone(storage, "310000000000000008")).toEqual([]);
    sql.exec(
      "INSERT INTO requests (user_id,hollow_id,note,created_at) VALUES ('310000000000000008','h','',1)",
    );
    expect(findAnyone(storage, "310000000000000008")).toMatchObject([
      { name: "Unnamed player" },
    ]);
    expect(findAnyone(storage, "shores")).toMatchObject([{ id: "them" }]);
  });
});

it("shows what goes and what they are, and changes nothing", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    const look = (now: number) =>
      lookAt(storage, "them", { now, roles: ROLES });
    expect(look(1_000)).toMatchObject({
      id: "them",
      name: NAME,
      number: "9",
      teams: ["Letterkenny"],
      captain: false,
      alternate: false,
      goalieAt: null,
      openSharpening: false,
      administrator: false,
      league: false,
      film: false,
      texts: [],
    });
    sql.exec(
      "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('blue','them','x',1)",
    );
    sql.exec('UPDATE profiles SET roles=\'["role-c","role-admin"]\'');
    game(sql, "g", 5_000);
    sql.exec("INSERT INTO rosters (game_id,updated_at) VALUES ('g',1)");
    sql.exec(
      "INSERT INTO roster_slots (game_id,slot,position,line,person_id) VALUES ('g','G1','G',1,'them')",
    );
    sql.exec(
      "INSERT INTO sessions (id,config) VALUES ('s',?)",
      JSON.stringify({ creatorId: ACCOUNT, startsAt: 6_000 }),
    );
    sql.exec("INSERT INTO film_notes (game_id,note) VALUES ('g',?)", NAME);
    const before = sql.exec("SELECT total_changes() n").one().n;
    const seen = look(1_000);
    expect(sql.exec("SELECT total_changes() n").one().n).toBe(before);
    expect(seen).toMatchObject({
      goalieAt: 5_000,
      openSharpening: true,
      administrator: true,
      texts: [{ table: "film_notes", team: "Letterkenny" }],
    });
    expect(seen?.counts).toContainEqual({ kind: "lineups", count: 1 });
    expect(seen?.counts).toContainEqual({ kind: "settings", count: 1 });
    expect(look(9_000)).toMatchObject({
      goalieAt: null,
      openSharpening: false,
    });
  });
});

it("works in a store without the team part", async () => {
  await store((storage) => {
    runMigrations(storage, CORE_MIGRATIONS);
    const { sql } = storage;
    sql.exec("INSERT INTO people (id,name) VALUES ('them',?)", NAME);
    sql.exec(
      "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,'them','[]')",
      ACCOUNT,
    );
    sql.exec(
      "INSERT INTO requests (user_id,hollow_id,note,created_at) VALUES (?,'h',?,1)",
      ACCOUNT,
      NAME,
    );
    expect(findAnyone(storage, ACCOUNT)).toMatchObject([{ id: "them" }]);
    const look = lookAt(storage, "them", { now: 1, roles: ROLES });
    expect(look).toMatchObject({ name: NAME, goalieAt: null, league: false });
    expect(look?.counts).toContainEqual({ kind: "sharpening", count: 1 });
    expect(look?.texts).toMatchObject([{ table: "requests", column: "note" }]);
  });
});

it("finds one mention in a season of film", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    const numbers =
      "WITH RECURSIVE i(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM i WHERE n<?1-1)";
    // Forty games of two hundred clips, eight readings each.
    sql.exec(
      `${numbers} INSERT INTO hone_jobs (id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,request,quote)
       SELECT 'job-'||n,'blue','fixture-'||n,'deep','game','gone','ready',1,1,1,'1','2','Home','Away','{}','{}' FROM i`,
      40,
    );
    sql.exec(
      `${numbers} INSERT INTO hone_clips (id,job,source,angle,start,"end",at,score,expires,samples,source_only,stills)
       SELECT 'clip-'||n,'job-'||(n/200),'film-'||n,'rink',n,n+8,n,50,1893456000000,
         '['||substr(replace(hex(zeroblob(1500)),'00','0.5,'),1,1200)||'0]',0,'[]' FROM i`,
      8_000,
    );
    sql.exec(
      `${numbers} INSERT INTO hone_reads (clip,side,metric,observed,confidence,jersey,unit,at)
       SELECT 'clip-'||(n/8),'home','metric-'||(n%8),1,0.8,n%99,'seconds',n FROM i`,
      64_000,
    );
    sql.exec(
      `${numbers} INSERT INTO hone_runs (job,mode,kind,versions,settings,commit_sha,seconds,evidence,files,bytes,digest,at,expires)
       SELECT 'job-'||n,'film','game','{}',
         CASE n WHEN 31 THEN '{"seen":["'||?2||'"]}' ELSE hex(zeroblob(100000)) END,
         '',1,'none',1,1,'',1,1 FROM i`,
      40,
      ACCOUNT,
    );
    const { left } = proofOf(storage, known(sql));
    expect(left.filter((each) => each.table.startsWith("hone_"))).toEqual([
      {
        table: "hone_runs",
        column: "settings",
        row: { job: "job-31" },
        what: "id",
      },
    ]);
  });
});
