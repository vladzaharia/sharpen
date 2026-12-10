import { describe, expect, it } from "vitest";
import { BOOK_REGISTRY, BOOKS, FEATURES } from "../src/team/rules/books/books";
import type {
  BookDescriptor,
  RevisionFile,
} from "../src/team/rules/books/types";
import { validateBooks } from "../src/team/rules/books/validate";
import {
  checkValue,
  FLOOR_FIELDS,
  keysOf,
  SCHEMA_VERSION,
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
    links: {
      page: `https://example.test/${id}`,
      document: `https://example.test/${id}.pdf`,
    },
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
      document: {
        url: `https://example.test/${id}.pdf`,
        sha256: "a".repeat(64),
        pageOffset: 2,
      },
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
  validateBooks(books, files);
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

  it("passes the shipped registry, which has no revision files yet", () => {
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

  it("refuses a chain deeper than three books, a repeated id, a bad pattern and a bad link", () => {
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
            links: { page: "http://example.test", document: "nope" },
          }),
        ],
      ),
    ).toEqual([
      expect.stringMatching(/nat: is registered twice/),
      expect.stringMatching(/lea2\.extends: a league book extends a national/),
      expect.stringMatching(/lea2\.extends: a chain is at most 3 books/),
      expect.stringMatching(/x\.ruleFormat: needs a valid pattern/),
      expect.stringMatching(/x\.links\.page: needs an https link/),
      expect.stringMatching(/x\.links\.document: needs an https link/),
    ]);
  });

  it("refuses an unknown key among the keys the league decides", () => {
    one([], /nat\.leagueDecides: unknown or repeated key nope/, [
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
    for (const version of [0, 2, "1", null])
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
      expect.stringMatching(/entries\[0\]\.title: needs text of 1 to 80/),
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
          d.document = { url: "ftp://x", sha256: "A", pageOffset: -1 };
        }),
      ),
    ).toEqual([
      expect.stringMatching(/effectiveFrom: needs a YYYY-MM-DD date/),
      expect.stringMatching(/document\.url: needs an https link/),
      expect.stringMatching(/document\.sha256: needs a lowercase SHA-256/),
      expect.stringMatching(/document\.pageOffset: needs a whole number/),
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

  it("refuses a book whose link is not its latest file, or a book with files and no links", () => {
    one(
      edit("nat/e1-r2.json", (d) => {
        (d.document as Json).url = "https://example.test/nat-2027.pdf";
      }),
      /books\.ts nat\.links\.document: needs the file of nat\/e1-r2\.json/,
    );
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
      "lea/e1-r1.json claims.appeal_minimum_games: 2 is below the floor of 4 in nat/e1-r2.json",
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
    for (const f of files)
      if (f.path.startsWith("mem/"))
        (f.data.document as Json).url = "https://example.test/mem.pdf";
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
  it("reads every key in the current version, and no other version", () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(keysOf(1)).toEqual(VALUE_KEYS);
    expect(VALUE_KEYS).toHaveLength(25);
    expect(keysOf(2)).toBeNull();
    expect(keysOf("1")).toBeNull();
    expect(checkValue("major_minimum", { games: 2 }, 1)).toBeNull();
    expect(checkValue("major_minimum", { games: 2 }, 2)).toBe(
      "schema version 2 has no reader",
    );
    expect(checkValue("nope", 1, 1)).toBe("no key nope");
    expect(checkValue("toString", 1, 1)).toBe("no key toString");
    expect(checkValue("count_match", "yes", 1)).toBe("true or false");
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
