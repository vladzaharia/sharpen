import { describe, expect, it } from "vitest";
import { BOOK_REGISTRY, BOOKS, FEATURES } from "../src/team/rules/books/books";
import type {
  BookDescriptor,
  RevisionFile,
} from "../src/team/rules/books/types";
import {
  floorInForce,
  VALIDATOR_RULES,
  type ValidatorRule,
  validateBooks,
} from "../src/team/rules/books/validate";
import {
  checkValue,
  FLOOR_FIELDS,
  keysOf,
  SCHEMA_VERSION,
  SCHEMA_VERSIONS,
  VALUE_KEYS,
  validateValue,
} from "../src/team/rules/values";

// Fixtures are built here, never shipped as data. Books are made up and every
// number is illustrative, not a rule value of any governing body.
type Json = Record<string, unknown>;

const book = (
  id: string,
  kind: string,
  parent: string | null,
  more: Json = {},
): BookDescriptor =>
  ({
    id,
    kind,
    extends: parent,
    name: id.toUpperCase(),
    ruleFormat: "\\d{3}(\\([a-z]\\))?",
    links: { page: `https://example.test/${id}` },
    leagueDecides: [],
    ...more,
  }) as unknown as BookDescriptor;

const NAT = book("nat", "national", null);
const MEM = book("mem", "member", "nat");
const LEA = book("lea", "league", "mem", { leagueDecides: ["count_match"] });
const TEST_BOOKS = [NAT, MEM, LEA];

const unsetAll = () =>
  Object.fromEntries(VALUE_KEYS.map((key) => [key, { unset: true }]));
const games = (n: number, more: Json = {}) => ({
  value: { games: n },
  rule: "101",
  page: 3,
  ...more,
});

function file(
  id: string,
  name: string,
  claims: Json = {},
  more: Json = {},
): RevisionFile & { data: Json } {
  const [edition, revision] = name.split("-r");
  return {
    path: `${id}/${name}.json`,
    data: {
      schemaVersion: 1,
      edition,
      revision: Number(revision),
      effectiveFrom: null,
      reviewBy: "2030-01-01",
      documents: [
        {
          id: "main",
          url: `https://example.test/${id}.pdf`,
          sha256: "a".repeat(64),
          pageOffset: 2,
        },
      ],
      claims: { ...unsetAll(), ...claims },
      entries: [
        {
          key: "appeals",
          topic: "appeals",
          title: "Appeals",
          summary: "Fixture summary in our own words.",
          rule: "101",
          page: 3,
        },
      ],
      gaps: [],
      notes: [],
      ...more,
    },
  };
}

/** A sound library: a floor in the national book, inherited down the chain. */
const library = () => [
  file("nat", "e1-r1", { appeal_minimum_games: games(3, { floor: true }) }),
  file(
    "nat",
    "e1-r2",
    { appeal_minimum_games: games(4, { floor: true }) },
    {
      effectiveFrom: "2027-06-01",
    },
  ),
  file("mem", "e1-r1", {
    appeal_minimum_games: { inherit: true },
    major_minimum: games(2),
    count_match: { unset: true, leagueDecides: true, rule: "102", page: 4 },
  }),
  file(
    "lea",
    "e1-r1",
    {
      appeal_minimum_games: { inherit: true, rule: "103(a)", page: 5 },
      count_match: { unset: true, leagueDecides: true },
    },
    {
      gaps: [
        { label: "By division", rule: "104", page: 6, feature: "divisions" },
      ],
    },
  ),
];

const run = (files: RevisionFile[], books = TEST_BOOKS) =>
  validateBooks(books, files).map((p) => p.text);
/** Exactly one problem, matching. */
const one = (files: RevisionFile[], pattern: RegExp, books = TEST_BOOKS) =>
  expect(run(files, books)).toEqual([expect.stringMatching(pattern)]);

/** The library with one file changed. */
function edit(path: string, change: (data: Json) => void) {
  const files = library();
  const target = files.find((f) => f.path === path);
  if (!target) throw new Error(path);
  change(target.data);
  return files;
}
const claims = (data: Json) => data.claims as Json;

describe("rulebook registry", () => {
  it("registers the four books with their parent chain", () => {
    expect(BOOKS.map((b) => [b.id, b.kind, b.extends])).toEqual([
      ["usah", "national", null],
      ["hockey-canada", "national", null],
      ["bc-hockey", "member", "hockey-canada"],
      ["khl", "league", "usah"],
    ]);
    expect(BOOK_REGISTRY.khl.name).toBe("Kraken Hockey League");
    expect([...BOOK_REGISTRY.khl.leagueDecides].sort()).toEqual([
      "count_game_misconduct_with_major",
      "count_match",
      "reentry_window",
      "served_across_teams",
      "served_on_forfeit",
    ]);
    expect(new Set(FEATURES).size).toBe(FEATURES.length);
  });

  it("accepts the published book descriptors independently of the revision files", () => {
    expect(validateBooks(BOOKS, [])).toEqual([]);
  });

  it("refuses a parent that is not registered", () => {
    one([], /lea\.extends: parent gone is not registered/, [
      NAT,
      book("lea", "league", "gone"),
    ]);
  });

  it("refuses a national book with a parent and a member of a league", () => {
    expect(
      run(
        [],
        [NAT, book("nat2", "national", "nat"), LEA, book("m", "member", "lea")],
      ),
    ).toEqual([
      expect.stringMatching(/nat2\.extends: a national book has no parent/),
      expect.stringMatching(/lea\.extends: parent mem is not registered/),
      expect.stringMatching(/m\.extends: a member book extends a national/),
    ]);
  });

  it("refuses a repeated id, a league under a league, a bad pattern and a bad link", () => {
    expect(
      run(
        [],
        [
          NAT,
          MEM,
          LEA,
          book("lea2", "league", "lea"),
          book("nat", "national", null),
          book("x", "national", null, {
            ruleFormat: "(",
            links: { page: "http://example.test" },
          }),
        ],
      ),
    ).toEqual([
      expect.stringMatching(/nat: is registered twice/),
      expect.stringMatching(/lea2\.extends: a league book extends a national/),
      expect.stringMatching(/x\.ruleFormat: needs a valid pattern/),
      expect.stringMatching(/x\.links\.page: needs an https link/),
    ]);
  });

  it("refuses an unknown key among the keys the league decides", () => {
    one([], /nat\.leagueDecides: unknown key nope/, [
      book("nat", "national", null, { leagueDecides: ["nope"] }),
    ]);
  });
});

describe("revision files", () => {
  it("passes a sound library", () => {
    expect(run(library())).toEqual([]);
  });

  it("refuses a revision missing a key", () => {
    one(
      edit("nat/e1-r1.json", (d) => {
        delete claims(d).count_match;
      }),
      /nat\/e1-r1\.json claims\.count_match: missing/,
    );
  });

  it("refuses an unknown key", () => {
    one(
      edit("nat/e1-r1.json", (d) => {
        claims(d).nope = { unset: true };
      }),
      /claims\.nope: unknown key/,
    );
  });

  it("refuses an extra field on a revision, a claim, a value and an entry", () => {
    one(
      edit("mem/e1-r1.json", (d) => {
        d.book = "mem";
      }),
      /mem\/e1-r1\.json: extra field book/,
    );
    expect(
      run(
        edit("mem/e1-r1.json", (d) => {
          claims(d).count_match = { unset: true, leagueDecides: true, x: 1 };
          claims(d).major_minimum = {
            ...games(2),
            value: { games: 2, extra: 1 },
          };
          claims(d).window_months = { inherit: true, value: 1 };
          (d.entries as Json[])[0] = {
            ...(d.entries as Json[])[0],
            body: "x",
          };
        }),
      ),
    ).toEqual([
      expect.stringMatching(/claims\.major_minimum\.value: needs no extra/),
      expect.stringMatching(/claims\.window_months: extra field inherit/),
      expect.stringMatching(/claims\.window_months: missing rule/),
      expect.stringMatching(/claims\.window_months: missing page/),
      expect.stringMatching(/claims\.count_match: extra field x/),
      expect.stringMatching(/entries\[0\]: extra field body/),
    ]);
  });

  it("refuses a schema version without a reader", () => {
    for (const version of [0, 3, "1", null])
      one(
        edit("nat/e1-r1.json", (d) => {
          d.schemaVersion = version;
        }),
        /nat\/e1-r1\.json schemaVersion: .* has no reader/,
      );
  });

  it("refuses inherit in a national book", () => {
    one(
      edit("nat/e1-r1.json", (d) => {
        claims(d).count_match = { inherit: true };
      }),
      /nat\/e1-r1\.json claims\.count_match: a national book cannot inherit/,
    );
  });

  it("refuses inherit, or plain unset, on a key the league decides", () => {
    one(
      edit("lea/e1-r1.json", (d) => {
        claims(d).count_match = { inherit: true };
      }),
      /lea\/e1-r1\.json claims\.count_match: the league decides this key: never inherit/,
    );
    one(
      edit("lea/e1-r1.json", (d) => {
        claims(d).count_match = { unset: true };
      }),
      /claims\.count_match: the league decides this key: unset needs leagueDecides/,
    );
    expect(
      run(
        edit("lea/e1-r1.json", (d) => {
          claims(d).count_match = { value: true, rule: "105", page: 7 };
        }),
      ),
    ).toEqual([]);
  });

  it("refuses an inherit with no parent revision in force", () => {
    one(
      library().filter((f) => !f.path.startsWith("nat/")),
      /mem\/e1-r1\.json claims\.appeal_minimum_games: inherits, but nat has no revision in force/,
    );
  });

  it("refuses a value its shape does not fit, and a claim of no kind", () => {
    expect(
      run(
        edit("mem/e1-r1.json", (d) => {
          claims(d).major_minimum = games(0);
          claims(d).count_match = { leagueDecides: true };
        }),
      ),
    ).toEqual([
      expect.stringMatching(
        /claims\.major_minimum\.value: needs a whole number from 1/,
      ),
      expect.stringMatching(
        /claims\.count_match: needs a value, inherit or unset claim/,
      ),
    ]);
  });

  it("refuses a rule that does not match the book's format, and a book with no format", () => {
    one(
      edit("mem/e1-r1.json", (d) => {
        claims(d).major_minimum = { ...games(2), rule: "Rule 9" };
      }),
      /claims\.major_minimum\.rule: rule Rule 9 does not match the book's ruleFormat/,
    );
    one(
      library().filter((f) => f.path === "nat/e1-r1.json"),
      /nat\/e1-r1\.json: book nat has no ruleFormat/,
      [book("nat", "national", null, { ruleFormat: null })],
    );
  });

  it("refuses a rule without its page on an inherit or unset claim", () => {
    one(
      edit("mem/e1-r1.json", (d) => {
        claims(d).window_months = { unset: true, rule: "106" };
      }),
      /claims\.window_months\.page: needs a whole number/,
    );
  });

  it("refuses a gap whose feature FEATURES does not list", () => {
    one(
      edit("lea/e1-r1.json", (d) => {
        d.gaps = [{ label: "Days", rule: "104", page: 6, feature: "nope" }];
      }),
      /lea\/e1-r1\.json gaps\[0\]\.feature: nope is not in FEATURES/,
    );
  });

  it("refuses publisher wording: quotation marks and long text", () => {
    expect(
      run(
        edit("nat/e1-r1.json", (d) => {
          (d.entries as Json[])[0] = {
            ...(d.entries as Json[])[0],
            summary: "The book says “this”.",
            title: "x".repeat(81),
          };
          d.notes = ["y".repeat(301), 'A "quoted" note'];
        }),
      ),
    ).toEqual([
      expect.stringMatching(/entries\[0\]\.title: needs text of 1 to 60/),
      expect.stringMatching(/entries\[0\]\.summary: has a quotation mark/),
      expect.stringMatching(/notes\[0\]: needs text of 1 to 300/),
      expect.stringMatching(/notes\[1\]: has a quotation mark/),
    ]);
  });

  it("refuses a repeated entry key and an unknown topic", () => {
    expect(
      run(
        edit("nat/e1-r1.json", (d) => {
          const [entry] = d.entries as Json[];
          d.entries = [entry, { ...entry, topic: "nope" }];
        }),
      ),
    ).toEqual([
      expect.stringMatching(/entries\[1\]\.key: repeats appeals/),
      expect.stringMatching(/entries\[1\]\.topic: needs a known topic/),
    ]);
  });

  it("refuses bad dates, a bad document and a review date before the start", () => {
    expect(
      run(
        edit("nat/e1-r2.json", (d) => {
          d.effectiveFrom = "2027-02-30";
          d.documents = [
            { id: "main", url: "ftp://x", sha256: "A", pageOffset: 3000 },
          ];
        }),
      ),
    ).toEqual([
      expect.stringMatching(/effectiveFrom: needs a YYYY-MM-DD date/),
      expect.stringMatching(/documents\[0\]\.url: needs an https link/),
      expect.stringMatching(
        /documents\[0\]\.sha256: needs a lowercase SHA-256/,
      ),
      expect.stringMatching(/documents\[0\]\.pageOffset: needs a whole number/),
    ]);
    one(
      edit("nat/e1-r2.json", (d) => {
        d.reviewBy = "2027-06-01";
      }),
      /nat\/e1-r2\.json reviewBy: needs a date after effectiveFrom/,
    );
  });

  it("refuses a file name that disagrees with its edition and revision, or no registered book", () => {
    one(
      edit("nat/e1-r2.json", (d) => {
        d.revision = 3;
      }),
      /nat\/e1-r2\.json: name needs e1-r3\.json/,
    );
    one(
      [...library(), file("gone", "e1-r1")],
      /gone\/e1-r1\.json: needs <registered book>/,
    );
    const files = library();
    one(
      [...files, files[0] as RevisionFile],
      /nat\/e1-r1\.json: is listed twice/,
    );
  });
});

describe("effective dates", () => {
  it("refuses two revisions on one date", () => {
    one(
      [...library(), file("nat", "e2-r1", {}, { effectiveFrom: "2027-06-01" })],
      /nat\/e\d-r\d\.json: shares effectiveFrom with/,
    );
  });

  it("refuses revisions out of order within an edition", () => {
    one(
      [...library(), file("nat", "e1-r3", {}, { effectiveFrom: "2027-01-01" })],
      /revisions of e1 run 1 up in effectiveFrom order/,
    );
  });

  it("refuses a second open revision, an earliest with a date and interleaved editions", () => {
    expect(
      run([
        file("nat", "e1-r1", {}, { effectiveFrom: "2026-01-01" }),
        file("nat", "e2-r1", {}, { effectiveFrom: "2026-06-01" }),
        file("nat", "e1-r2", {}, { effectiveFrom: "2027-01-01" }),
      ]),
    ).toEqual([
      expect.stringMatching(
        /nat\/e1-r1\.json: the earliest revision needs effectiveFrom null/,
      ),
      expect.stringMatching(/nat\/e1-r2\.json: edition e1 is interrupted/),
    ]);
    one(
      [file("nat", "e1-r1"), file("nat", "e1-r2")],
      /nat\/e1-r\d\.json: only the earliest revision has effectiveFrom null/,
    );
  });

  it("refuses a book with files and no links", () => {
    one(
      library().filter((f) => f.path.startsWith("nat/")),
      /books\.ts nat\.links: a book with revisions needs links/,
      [book("nat", "national", null, { links: null })],
    );
  });
});

describe("floors", () => {
  it("allows a child at or above its parent's floor", () => {
    expect(
      run(
        edit("mem/e1-r1.json", (d) => {
          claims(d).appeal_minimum_games = games(4);
        }),
      ),
    ).toEqual([]);
  });

  it("refuses a child below a parent's floor in force during its revision", () => {
    one(
      edit("mem/e1-r1.json", (d) => {
        claims(d).appeal_minimum_games = games(3);
      }),
      /mem\/e1-r1\.json claims\.appeal_minimum_games: 3 is below the floor of 4 in nat\/e1-r2\.json/,
    );
  });

  it("refuses a league below a floor it reaches through an inheriting member", () => {
    expect(
      run(
        edit("lea/e1-r1.json", (d) => {
          claims(d).appeal_minimum_games = games(2, { floor: true });
        }),
      ),
    ).toEqual([
      "lea/e1-r1.json claims.appeal_minimum_games: 2 is below the floor of 3 in nat/e1-r1.json",
      "lea/e1-r1.json claims.appeal_minimum_games: 2 is below the floor of 4 in nat/e1-r2.json from 2027-06-01: add a revision of lea on that date",
    ]);
  });

  it("checks only the parent revisions in force during the child's period", () => {
    const files = edit("mem/e1-r1.json", (d) => {
      claims(d).appeal_minimum_games = games(3);
    });
    files.push(
      file(
        "mem",
        "e1-r2",
        { appeal_minimum_games: games(4) },
        {
          effectiveFrom: "2027-06-01",
        },
      ),
    );
    expect(run(files)).toEqual([]);
  });

  it("refuses a floor on a value that is not one number, and a false floor", () => {
    expect(
      run(
        edit("mem/e1-r1.json", (d) => {
          claims(d).window_months = {
            value: { months: 12, rolling: true },
            rule: "107",
            page: 8,
            floor: true,
          };
          claims(d).major_minimum = games(2, { floor: false });
        }),
      ),
    ).toEqual([
      expect.stringMatching(/claims\.major_minimum\.floor: is true or absent/),
      expect.stringMatching(
        /claims\.window_months\.floor: only a single-number value has a floor/,
      ),
    ]);
  });
});

describe("values by schema version", () => {
  it("reads the supported versions and refuses unknown versions", () => {
    expect(SCHEMA_VERSION).toBe(2);
    expect([...(keysOf(SCHEMA_VERSION) ?? [])].sort()).toEqual(
      [...VALUE_KEYS].sort(),
    );
    expect(keysOf(3)).toBeNull();
    expect(keysOf("1")).toBeNull();
    expect(checkValue("major_minimum", { games: 2 }, 1)).toBeNull();
    expect(checkValue("major_minimum", { games: 2 }, 3)).toBe(
      "schema version 3 has no reader",
    );
    expect(checkValue("nope", 1, 1)).toBe("no key nope");
    expect(checkValue("toString", 1, 1)).toBe("no key toString");
    expect(checkValue("count_match", "yes", 1)).toBe("true or false");
  });

  it("preserves the original shapes and reads qualified claims in the second version", () => {
    const match = { games: 1, openEnded: true, ifSuspended: true };
    const window = { months: 12, rolling: null };
    expect(checkValue("match_minimum", match, 1)).toBe("no ifSuspended");
    expect(checkValue("window_months", window, 1)).toBe("true or false");
    expect(checkValue("match_minimum", match, 2)).toBeNull();
    expect(checkValue("window_months", window, 2)).toBeNull();
  });
  it("allows a floor only on single-number shapes", () => {
    for (const [key, field] of Object.entries(FLOOR_FIELDS))
      expect(checkValue(key, { [field]: 1 }, 1)).toBeNull();
    expect(Object.keys(FLOOR_FIELDS)).not.toContain("match_minimum");
  });

  it("keeps validateValue as it was", () => {
    expect(validateValue("major_minimum", { games: 2 })).toBe('{"games":2}');
    expect(validateValue("count_match", null)).toBeNull();
    expect(() => validateValue("nope", 1)).toThrow("Choose a rule value.");
  });
});

describe("schema version 1 is frozen", () => {
  it("lists exactly the 25 keys of design 6, whatever KEYS gains", () => {
    expect(keysOf(1)).toEqual([
      "penalty_length",
      "three_penalty_limit",
      "three_penalty_ladder",
      "major_minimum",
      "second_major_minimum",
      "third_major_minimum",
      "game_misconduct_games",
      "match_minimum",
      "window_months",
      "appeal_minimum_games",
      "appeal_days",
      "roster_skaters",
      "roster_goalies",
      "start_minimum",
      "forfeit_below",
      "playoff_minimum_games",
      "division_gap",
      "forfeit_playoff_risk",
      "ineligible_ladder",
      "reentry_total_games",
      "served_on_forfeit",
      "served_across_teams",
      "count_game_misconduct_with_major",
      "count_match",
      "reentry_window",
    ]);
    expect(Object.isFrozen(keysOf(1))).toBe(true);
  });

  it("keeps every key of a version in the next", () => {
    const versions = Object.keys(SCHEMA_VERSIONS).map(Number);
    expect(versions).toEqual(versions.map((_, i) => i + 1));
    for (const v of versions.slice(1))
      for (const key of keysOf(v - 1) ?? []) expect(keysOf(v)).toContain(key);
  });
});

/** A floored game count on one book, for the chain cases. */
const appeal = (n: number, floor = false) => ({
  appeal_minimum_games: games(n, floor ? { floor: true } : {}),
});
const AT = "claims.appeal_minimum_games";

describe("floors bind every descendant", () => {
  it("refuses a league that claims unset, with or without leagueDecides, under a floor", () => {
    for (const unset of [{ unset: true }, { unset: true, leagueDecides: true }])
      expect(
        run(
          edit("lea/e1-r1.json", (d) => {
            claims(d).appeal_minimum_games = unset;
          }),
        ),
      ).toEqual([
        `lea/e1-r1.json ${AT}: is unset under the floor of 3 in nat/e1-r1.json; claim inherit or a value of at least 3`,
        `lea/e1-r1.json ${AT}: is unset under the floor of 4 in nat/e1-r2.json from 2027-06-01: add a revision of lea on that date; claim inherit or a value of at least 4`,
      ]);
  });

  it("refuses a league below a national floor past a member's higher value without a floor", () => {
    const files = [
      file("nat", "e1-r1", appeal(3, true)),
      file("mem", "e1-r1", appeal(5)),
      file("lea", "e1-r1", {
        ...appeal(1),
        count_match: { unset: true, leagueDecides: true },
      }),
    ];
    expect(run(files)).toEqual([
      `lea/e1-r1.json ${AT}: 1 is below the floor of 3 in nat/e1-r1.json`,
    ]);
  });

  it("refuses a member's unset and a league below the floor past it", () => {
    const files = [
      file("nat", "e1-r1", appeal(3, true)),
      file("mem", "e1-r1"),
      file("lea", "e1-r1", {
        ...appeal(1),
        count_match: { unset: true, leagueDecides: true },
      }),
    ];
    expect(run(files)).toEqual([
      `mem/e1-r1.json ${AT}: is unset under the floor of 3 in nat/e1-r1.json; claim inherit or a value of at least 3`,
      `lea/e1-r1.json ${AT}: 1 is below the floor of 3 in nat/e1-r1.json`,
    ]);
  });

  it("refuses a child under a parent floor that starts later, until the child has a revision on that date", () => {
    const files = [
      file("nat", "e1-r1", appeal(1)),
      file("nat", "e1-r2", appeal(4, true), { effectiveFrom: "2027-06-01" }),
      file("mem", "e1-r1", appeal(3)),
    ];
    expect(run(files)).toEqual([
      `mem/e1-r1.json ${AT}: 3 is below the floor of 4 in nat/e1-r2.json from 2027-06-01: add a revision of mem on that date`,
    ]);
    files.push(
      file("mem", "e1-r2", appeal(4), { effectiveFrom: "2027-06-01" }),
    );
    expect(run(files)).toEqual([]);
  });

  it("lets a child go lower once a later parent revision drops the floor", () => {
    const files = [
      file("nat", "e1-r1", appeal(3, true)),
      file("nat", "e1-r2", appeal(2), { effectiveFrom: "2027-06-01" }),
      file("mem", "e1-r1", appeal(3)),
      file("mem", "e1-r2", appeal(2), { effectiveFrom: "2027-06-01" }),
    ];
    expect(run(files)).toEqual([]);
    (files[2] as { data: Json }).data.claims = { ...unsetAll(), ...appeal(2) };
    expect(run(files)).toEqual([
      `mem/e1-r1.json ${AT}: 2 is below the floor of 3 in nat/e1-r1.json`,
    ]);
  });

  it("answers the floor in force for a book and date from its whole chain", () => {
    const revisions = library().map((f) => ({
      book: f.path.split("/")[0] as string,
      file: f.path,
      revision: f.data as never,
    }));
    const at = (date: string) =>
      floorInForce(TEST_BOOKS, revisions, "lea", "appeal_minimum_games", date);
    expect(at("2026-01-01")).toEqual({ value: 3, file: "nat/e1-r1.json" });
    expect(at("2027-06-01")).toEqual({ value: 4, file: "nat/e1-r2.json" });
    expect(
      floorInForce(TEST_BOOKS, revisions, "lea", "major_minimum", "2027-06-01"),
    ).toBeNull();
  });
});

describe("entries, gaps and documents", () => {
  it("lets a league entry replace an ancestor's entry and mark League decides", () => {
    const files = edit("lea/e1-r1.json", (d) => {
      Object.assign((d.entries as Json[])[0] as Json, {
        overrides: "appeals",
        leagueDecides: true,
      });
    });
    expect(run(files)).toEqual([]);
  });

  it("keeps a partial local variation tied to distinct, published ancestor entries", () => {
    const variations = (keys: unknown) =>
      edit("lea/e1-r1.json", (d) => {
        ((d.entries as Json[])[0] as Json).varies = keys;
      });
    expect(run(variations(["appeals"]))).toEqual([]);
    for (const invalid of ["appeals", [], ["appeals", "appeals"]])
      one(variations(invalid), /varies: needs distinct ancestor entry keys/);
    one(
      variations(["unknown"]),
      /varies: no ancestor has entry unknown in force/,
    );
  });

  it("links a gap to the keys it leaves unset", () => {
    const files = edit("lea/e1-r1.json", (d) => {
      ((d.gaps as Json[])[0] as Json).keys = ["window_months"];
    });
    expect(run(files)).toEqual([]);
  });

  it("cites a second document, and allows an offset below zero for an excerpt", () => {
    const files = edit("mem/e1-r1.json", (d) => {
      (d.documents as Json[]).push({
        id: "guide",
        url: "https://example.test/guide.pdf",
        sha256: "b".repeat(64),
        pageOffset: -2,
      });
      claims(d).major_minimum = games(3, { doc: "guide" });
    });
    expect(run(files)).toEqual([]);
  });

  it("reads only a claim's own fields, never inherited ones", () => {
    one(
      edit("mem/e1-r1.json", (d) => {
        claims(d).major_minimum = Object.create(games(2));
      }),
      /claims\.major_minimum: needs a value, inherit or unset claim/,
    );
  });
});

type Case = { books?: BookDescriptor[]; files: RevisionFile[] };
const registry = (...more: BookDescriptor[]): Case => ({
  books: [...TEST_BOOKS, ...more],
  files: [],
});
const x = (kind: string, parent: string | null, more: Json = {}) =>
  book("x", kind, parent, more);
const change = (path: string, fn: (d: Json) => void): Case => ({
  files: edit(path, fn),
});
const claim = (path: string, key: string, value: unknown) =>
  change(path, (d) => {
    claims(d)[key] = value;
  });
const entry = (more: Json) =>
  change("nat/e1-r1.json", (d) => {
    Object.assign((d.entries as Json[])[0] as Json, more);
  });
const gap = (more: Json) =>
  change("lea/e1-r1.json", (d) => {
    Object.assign((d.gaps as Json[])[0] as Json, more);
  });
const doc = (more: Json) =>
  change("nat/e1-r1.json", (d) => {
    Object.assign((d.documents as Json[])[0] as Json, more);
  });
const nat = (more: Json) =>
  change("nat/e1-r1.json", (d) => Object.assign(d, more));

/** For each rule, a case only that rule refuses: removing the rule lets its case pass. */
const ONLY: Record<ValidatorRule, () => Case> = {
  "book-id": () => registry(book("Bad", "national", null)),
  "book-repeated": () => registry(NAT),
  "book-name": () => registry(x("national", null, { name: "" })),
  "book-kind": () => registry(x("region", null)),
  "national-parent": () => registry(x("national", "nat")),
  "parent-missing": () => registry(x("league", "gone")),
  "member-parent": () => registry(x("member", "mem")),
  "league-parent": () => registry(x("league", "lea")),
  "rule-format-pattern": () =>
    registry(x("national", null, { ruleFormat: "(" })),
  "league-decides-unknown": () =>
    registry(x("national", null, { leagueDecides: ["nope"] })),
  "league-decides-repeated": () =>
    registry(
      x("national", null, { leagueDecides: ["count_match", "count_match"] }),
    ),
  "links-required": () => ({
    books: [book("nat", "national", null, { links: null }), MEM, LEA],
    files: library(),
  }),
  fields: () => nat({ book: "nat" }),
  link: () => doc({ url: "ftp://example.test" }),
  number: () => nat({ revision: 0 }),
  date: () =>
    change("nat/e1-r2.json", (d) => {
      d.effectiveFrom = "2027-02-30";
    }),
  text: () => nat({ notes: ["y".repeat(301)] }),
  quote: () => nat({ notes: ["A ‹quoted› note"] }),
  "control-character": () => nat({ notes: ["A​note"] }),
  "rule-number": () =>
    claim("mem/e1-r1.json", "major_minimum", games(2, { rule: "" })),
  "rule-format": () =>
    claim("mem/e1-r1.json", "major_minimum", games(2, { rule: "Rule 9" })),
  "file-name": () => ({ files: [...library(), file("gone", "e1-r1")] }),
  "file-repeated": () => {
    const files = library();
    return { files: [...files, files[0] as RevisionFile] };
  },
  "name-mismatch": () =>
    change("nat/e1-r2.json", (d) => {
      d.revision = 3;
    }),
  "schema-version": () => nat({ schemaVersion: 3 }),
  edition: () => nat({ edition: "e 1" }),
  "review-after-start": () =>
    change("nat/e1-r2.json", (d) => {
      d.reviewBy = "2027-06-01";
    }),
  "documents-list": () => nat({ documents: [] }),
  "document-id": () =>
    change("nat/e1-r1.json", (d) => {
      const [first] = d.documents as Json[];
      d.documents = [first, first];
    }),
  sha256: () => doc({ sha256: "A" }),
  "doc-unknown": () =>
    claim("mem/e1-r1.json", "major_minimum", games(2, { doc: "nope" })),
  "page-offset": () => doc({ pageOffset: -3 }),
  "no-rule-format": () => ({
    books: [book("nat", "national", null, { ruleFormat: null }), MEM, LEA],
    files: library(),
  }),
  "claims-object": () => nat({ claims: [] }),
  "unknown-key": () => claim("nat/e1-r1.json", "nope", { unset: true }),
  "missing-key": () =>
    change("nat/e1-r1.json", (d) => {
      delete claims(d).count_match;
    }),
  "claim-kind": () =>
    claim("mem/e1-r1.json", "count_match", { leagueDecides: true }),
  "value-shape": () => claim("mem/e1-r1.json", "major_minimum", games(0)),
  "floor-flag": () =>
    claim("mem/e1-r1.json", "major_minimum", games(2, { floor: false })),
  "floor-shape": () =>
    claim("mem/e1-r1.json", "window_months", {
      value: { months: 12, rolling: true },
      rule: "107",
      page: 8,
      floor: true,
    }),
  "inherit-flag": () =>
    claim("mem/e1-r1.json", "window_months", { inherit: false }),
  "national-inherit": () =>
    claim("nat/e1-r1.json", "count_match", { inherit: true }),
  "league-decides-inherit": () =>
    claim("lea/e1-r1.json", "count_match", { inherit: true }),
  "unset-flag": () =>
    claim("mem/e1-r1.json", "window_months", { unset: false }),
  "league-decides-flag": () =>
    claim("mem/e1-r1.json", "count_match", {
      unset: true,
      leagueDecides: false,
    }),
  "league-decides-unset": () =>
    claim("lea/e1-r1.json", "count_match", { unset: true }),
  "entries-list": () => nat({ entries: {} }),
  "entry-key": () => entry({ key: "Bad" }),
  "entry-repeated": () =>
    change("nat/e1-r1.json", (d) => {
      const [first] = d.entries as Json[];
      d.entries = [first, first];
    }),
  topic: () => entry({ topic: "nope" }),
  "gaps-list": () => nat({ gaps: {} }),
  feature: () => gap({ feature: "nope" }),
  "gap-key": () => gap({ keys: ["nope"] }),
  "gap-key-unset": () => gap({ keys: ["appeal_minimum_games"] }),
  "notes-list": () => nat({ notes: "note" }),
  "earliest-null": () =>
    change("nat/e1-r1.json", (d) => {
      d.effectiveFrom = "2026-01-01";
    }),
  "second-null": () => ({
    files: [file("nat", "e1-r1"), file("nat", "e1-r2")],
  }),
  tie: () => ({
    files: [
      ...library(),
      file("nat", "e2-r1", {}, { effectiveFrom: "2027-06-01" }),
    ],
  }),
  "edition-interrupted": () => ({
    files: [
      file("nat", "e1-r1"),
      file("nat", "e2-r1", {}, { effectiveFrom: "2026-06-01" }),
      file("nat", "e1-r2", {}, { effectiveFrom: "2027-01-01" }),
    ],
  }),
  "revision-order": () => ({
    files: [
      ...library(),
      file("nat", "e1-r3", {}, { effectiveFrom: "2027-01-01" }),
    ],
  }),
  "inherit-no-parent": () => ({
    files: library().filter((f) => !f.path.startsWith("nat/")),
  }),
  "below-floor": () =>
    claim("mem/e1-r1.json", "appeal_minimum_games", games(3)),
  "unset-under-floor": () =>
    claim("mem/e1-r1.json", "appeal_minimum_games", { unset: true }),
  overrides: () =>
    change("lea/e1-r1.json", (d) => {
      ((d.entries as Json[])[0] as Json).overrides = "nope";
    }),
};

describe("every validator rule", () => {
  it("has a case in the table, and the table names no other rule", () => {
    expect(Object.keys(ONLY).sort()).toEqual([...VALIDATOR_RULES].sort());
    expect(new Set(VALIDATOR_RULES).size).toBe(VALIDATOR_RULES.length);
  });

  it.each([...VALIDATOR_RULES])("%s alone refuses its case", (rule) => {
    const { books = TEST_BOOKS, files } = ONLY[rule]();
    const problems = validateBooks(books, files);
    expect(problems.length).toBeGreaterThan(0);
    expect([...new Set(problems.map((p) => p.rule))]).toEqual([rule]);
  });
});
