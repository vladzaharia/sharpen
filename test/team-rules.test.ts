import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RULES_PUBLISHED_LOCKED } from "../src/copy";
import { runMigrations } from "../src/core/migrations";
import { ruleKey } from "../src/mobile/model";
import { fileChangedKey } from "../src/team/league/rules-file";
import { teamModule } from "../src/team/module";
import { applyRuleAction } from "../src/team/rules/actions";
import { rulesView } from "../src/team/rules/api";
import { rulebooksOn } from "../src/team/rules/books/team";
import { playerFacts } from "../src/team/rules/facts";
import { gamedayRules } from "../src/team/rules/gameday";
import { rankRules, searchRules } from "../src/team/rules/search";
import { KHL_2026_09_15 } from "../src/team/rules/seed/khl-2026-09-15";
import { USAH_2025_29 } from "../src/team/rules/seed/usah-2025-29";
import {
  boundSets,
  listRules,
  ruleFor,
  ruleValue,
  ruleValues,
  seedRules,
} from "../src/team/rules/store";
import { validateValue } from "../src/team/rules/values";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  admin,
  guildId,
  namespace,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const root = { administrator: true, manager: true };
const manager = { administrator: false, manager: true };
const member = { administrator: false, manager: false };
let sequence = 0;
async function inServer<T>(
  run: (storage: DurableObjectStorage, sql: SqlStorage) => T,
): Promise<T> {
  const stub = namespace().getByName(`rules-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run(state.storage, state.storage.sql);
  });
}
const seeded = (
  run: (sql: SqlStorage, storage: DurableObjectStorage) => void,
) =>
  inServer((storage, sql) => {
    seedRules(storage, 1000);
    run(sql, storage);
  });
const act = (
  sql: SqlStorage,
  access: typeof root,
  payload: Record<string, unknown>,
  actor = "admin1",
) => applyRuleAction(sql, access, actor, payload, 5000);
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};
const khl = KHL_2026_09_15.id;
/** A draft copy of the published league rules: the only place an entry changes. */
const drafted = (sql: SqlStorage) =>
  act(sql, root, {
    action: "rule-set-copy",
    setId: khl,
    revisionLabel: "draft",
  }).setId as string;
const season = (sql: SqlStorage, ref: string) =>
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '9941', ?, 1)",
    ref,
  );

describe("seed", () => {
  it("fits the entry limits and keeps the spec's keys, pages and numbers", () => {
    for (const set of [KHL_2026_09_15, USAH_2025_29])
      for (const e of set.entries) {
        expect(e.title.length).toBeLessThanOrEqual(60);
        expect(e.body.length).toBeLessThanOrEqual(300);
        expect(e.key.length).toBeLessThanOrEqual(40);
        expect(e.page).toBeGreaterThan(0);
      }
    expect(USAH_2025_29.pageOffset).toBe(34);
    for (const set of [KHL_2026_09_15, USAH_2025_29])
      expect(new Set(set.entries.map((entry) => entry.key)).size).toBe(
        set.entries.length,
      );
  });

  it("inserts published sets once and never over an edit", async () => {
    await inServer((storage, sql) => {
      seedRules(storage, 1000);
      seedRules(storage, 2000);
      expect(rulebooksOn(sql)).toEqual([]);
      expect(
        sql
          .exec<{ id: string; state: string; published_at: number }>(
            "SELECT id, state, published_at FROM rule_sets ORDER BY id",
          )
          .toArray(),
      ).toEqual([
        { id: khl, state: "published", published_at: 1000 },
        { id: USAH_2025_29.id, state: "published", published_at: 1000 },
      ]);
      expect(
        sql
          .exec("SELECT 1 FROM rule_entries WHERE rule_set_id = ?", khl)
          .toArray(),
      ).toHaveLength(KHL_2026_09_15.entries.length);
      const draft = drafted(sql);
      act(sql, root, {
        action: "rule-entry-save",
        setId: draft,
        key: "dues",
        title: "Team dues",
        body: "Changed text.",
        citation: "p.5",
        page: 5,
        leagueDecides: false,
        expectedVersion: 0,
      });
      sql.exec(
        "DELETE FROM rule_entries WHERE rule_set_id = ? AND key = 'jerseys'",
        khl,
      );
      seedRules(storage, 3000);
      expect(
        sql
          .exec<{ title: string }>(
            "SELECT title FROM rule_entries WHERE rule_set_id = ? AND key = 'dues'",
            draft,
          )
          .one().title,
      ).toBe("Team dues");
      // The set exists, so a missing entry is not put back either.
      expect(
        sql
          .exec(
            "SELECT 1 FROM rule_entries WHERE rule_set_id = ? AND key = 'jerseys'",
            khl,
          )
          .toArray(),
      ).toHaveLength(0);
    });
  });

  it("inserts a seed as a draft when the league already has a published set", async () => {
    await inServer((storage, sql) => {
      sql.exec(
        `INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, state, created_by, created_at, published_at)
         VALUES ('other', 'league', 'khl', '9941', 'Other', 'rev 1/5/2027', 'https://x.test/a.pdf', 'aa', 'published', 'me', 1, 1)`,
      );
      seedRules(storage, 2000);
      expect(
        sql
          .exec<{ state: string }>(
            "SELECT state FROM rule_sets WHERE id = ?",
            khl,
          )
          .one().state,
      ).toBe("draft");
    });
  });

  it("retains the printed page offset of a separate source when an administrator copies a book", async () => {
    await inServer((storage, sql) => {
      const original = KHL_2026_09_15.entries[0];
      if (!original) throw new Error("Missing reference entry");
      const source = {
        url: "https://example.test/supplement.pdf",
        pageOffset: 2,
      };
      seedRules(storage, 0, [
        {
          ...KHL_2026_09_15,
          entries: [{ ...original, page: 26, source }],
          values: [],
        },
      ]);
      const id = drafted(sql);
      const item = rulesView(sql, root, { set: id }).entries.find(
        (entry) => entry.key === original.key,
      );
      expect(item?.url).toBe("https://example.test/supplement.pdf#page=28");
    });
  });

  it.each(USAH_2025_29.previousIds)(
    "advances national stock %s to the linked casebooks and goalie bench rule",
    async (previous) => {
      await inServer((storage, sql) => {
        seedRules(storage, 1, [{ ...USAH_2025_29, id: previous, entries: [] }]);
        seedRules(storage, 2);
        const reference = rulesView(sql, root, {});
        expect(reference.usah?.id).toBe(USAH_2025_29.id);
        expect(
          reference.entries.find(
            (entry) => entry.key === "goalie-visiting-bench",
          )?.url,
        ).toMatch(/#page=53$/);
        expect(
          reference.entries
            .filter((entry) => entry.key.startsWith("casebook-"))
            .map((entry) => entry.page),
        ).toEqual([8, 21, 55, 97, 161, 212]);
      });
    },
  );

  it("updates a stock publication while retaining its season's pinned version", async () => {
    await inServer((storage, sql) => {
      const prior = KHL_2026_09_15.previousIds[0];
      sql.exec(
        `INSERT INTO rule_sets (id,authority,provider,league_ref,title,revision_label,source_url,source_sha256,state,seed,created_by,created_at,published_at)
        VALUES (?,'league','khl','9941','Stock','Original','https://example.test/rules','hash','published',?,'system',1,1)`,
        prior,
        prior,
      );
      const season = "pinned";
      sql.exec(
        "INSERT INTO league_seasons (provider,league_ref,season_ref,discovered_at) VALUES ('khl','9941',?,1)",
        season,
      );
      sql.exec(
        "INSERT INTO season_rule_sets (provider,league_ref,season_ref,rule_set_id,set_by,set_at) VALUES ('khl','9941',?,?,'admin',1)",
        season,
        prior,
      );
      seedRules(storage, 2000);
      seedRules(storage, 3000);
      expect(boundSets(sql).league?.id).toBe(khl);
      expect(boundSets(sql, `khl:9941:${season}`).league?.id).toBe(prior);
    });
  });

  it("seeds the stated values and leaves unanswered ones unset", async () => {
    await seeded((sql) => {
      const sets = boundSets(sql);
      expect(ruleValue(sql, sets, "major_minimum")).toEqual({ games: 2 });
      expect(ruleValue(sql, sets, "playoff_minimum_games")).toEqual({
        fallWinter: 8,
        summer: 4,
      });
      expect(ruleValue(sql, sets, "roster_skaters")).toEqual({
        min: 9,
        max: 24,
      });
      expect(ruleValue(sql, sets, "penalty_length")).toMatchObject({
        early: { minor: 180, major: 420, misconduct: 600 },
        late: { minor: 120, major: 300, misconduct: 600 },
      });
      for (const key of [
        "served_on_forfeit",
        "served_across_teams",
        "count_game_misconduct_with_major",
        "count_match",
        "reentry_window",
      ])
        expect(ruleValue(sql, sets, key)).toBeNull();
      const all = ruleValues(sql, khl);
      expect(
        all.filter((v) => v.value === null).map((v) => v.key),
      ).toHaveLength(5);
    });
  });
});

describe("precedence and listing", () => {
  it("lists league entries by topic then sort, then USA Hockey", async () => {
    await seeded((sql) => {
      const listed = listRules(sql, boundSets(sql));
      expect(listed[0]?.key).toBe("captains");
      const firstUsah = listed.findIndex((e) => e.group === "usah");
      expect(
        listed.slice(0, firstUsah).every((e) => e.group === "league"),
      ).toBe(true);
      expect(listed.slice(firstUsah).every((e) => e.group === "usah")).toBe(
        true,
      );
      const league = listed.slice(0, firstUsah);
      const topics = league.map((e) => e.topic);
      expect(topics.indexOf("penalties")).toBeLessThan(
        topics.indexOf("suspensions"),
      );
      const nationalLimit = listed.find(
        (e) => e.key === "penalties-in-one-game",
      );
      expect(nationalLimit?.related).toContainEqual({
        label: "Local variation",
        title: "Three penalties in a game",
        url: `${KHL_2026_09_15.sourceUrl}#page=13`,
        key: "three-penalty-ejection",
        rule_set_id: khl,
      });
      expect(
        listed.find((e) => e.key === "progressive-suspensions")?.group,
      ).toBe("usah");
      expect(listed.find((e) => e.key === "registration")?.url).toBe(
        `${KHL_2026_09_15.sourceUrl}#page=4`,
      );
      expect(listed.find((e) => e.key === "timeout")?.url).toBe(
        `${USAH_2025_29.sourceUrl}#page=${206 + 34}`,
      );
    });
  });

  it("matches an override by a USA Hockey section as well as by key, and ships the real file links", async () => {
    await seeded((sql) => {
      expect(KHL_2026_09_15.sourceUrl).toBe(
        "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
      );
      expect(USAH_2025_29.sourceUrl).toBe(
        "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf",
      );
      sql.exec(
        "UPDATE rule_entries SET overrides = '404(b)' WHERE key = 'three-penalty-ejection'",
      );
      const keys = listRules(sql, boundSets(sql)).map((e) => e.key);
      expect(keys).not.toContain("game-misconduct");
      expect(keys).toContain("match");
    });
  });

  it("hides a USA Hockey entry a league entry replaces and prefers the league's", async () => {
    await seeded((sql) => {
      expect(ruleFor(sql, boundSets(sql), "game-misconduct")?.group).toBe(
        "usah",
      );
      const copy = act(sql, root, {
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "rev 1/5/2027",
      }).setId;
      sql.exec(
        "INSERT INTO rule_entries (rule_set_id, key, topic, title, body, citation, page, overrides, sort) VALUES (?, 'gm-league', 'suspensions', 'Game misconduct', 'League text.', 'p.1', 1, 'game-misconduct', 5)",
        copy,
      );
      act(sql, root, {
        action: "rule-set-publish",
        setId: copy,
        expectedVersion: 0,
      });
      const sets = boundSets(sql);
      expect(sets.league?.id).toBe(copy);
      const listed = listRules(sql, sets);
      expect(listed.some((e) => e.key === "game-misconduct")).toBe(false);
      expect(ruleFor(sql, sets, "gm-league")?.group).toBe("league");
      expect(ruleFor(sql, sets, "timeout")?.group).toBe("usah");
    });
  });

  it("answers from a season's own binding", async () => {
    await seeded((sql) => {
      season(sql, "2143");
      act(sql, manager, {
        action: "season-rules",
        season: "khl:9941:2143",
        setId: khl,
      });
      const copy = act(sql, root, {
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "rev 1/5/2027",
      }).setId;
      act(sql, root, {
        action: "rule-set-publish",
        setId: copy,
        expectedVersion: 0,
      });
      expect(boundSets(sql, "khl:9941:2143").league?.id).toBe(khl);
      expect(boundSets(sql, "khl:9941:2150").league?.id).toBe(copy);
      act(sql, manager, {
        action: "season-rules",
        season: "khl:9941:2143",
        setId: null,
      });
      expect(boundSets(sql, "khl:9941:2143").league?.id).toBe(copy);
    });
  });
});

describe("search", () => {
  it("matches word prefixes in title, text, citation and topic", async () => {
    await seeded((sql) => {
      const all = listRules(sql, boundSets(sql));
      const keys = (q: string) => searchRules(all, q).map((e) => e.key);
      expect(keys("jers")).toContain("jerseys");
      expect(keys("USA Hockey rule 106")).toContain("goals-and-benches");
      expect(keys("USAH 405(c)")).toContain("match-hearing");
      expect(keys("Kraken three penalties")).toContain(
        "three-penalty-ejection",
      );
      expect(keys("appeal")).toContain("appeals");
      expect(keys("equipment")).toContain("face-protection");
      expect(keys("p.13")).toContain("three-penalty-ejection");
      expect(keys("three penalties")).toContain("three-penalty-ejection");
      expect(keys("zzzz")).toEqual([]);
      expect(searchRules(all, "  ")).toEqual(all);
    });
  });

  it("keeps an exact rule paragraph together in every search surface", async () => {
    await seeded((sql) => {
      const library = listRules(sql, boundSets(sql), "reference");
      const target = ["goalie-visiting-bench"];
      expect(rankRules(library, "USAH 205(c)").map((e) => e.key)).toEqual(
        target,
      );
      expect(
        searchRules(library, "USA Hockey rule 205 (C)").map((e) => e.key),
      ).toEqual(target);
      expect(rankRules(library, "205c").map((e) => e.key)).toEqual(target);
      expect(searchRules(library, "constructor")).toEqual([]);
      const page = searchRules(library, "USAH p.205");
      expect(page.map((e) => e.key)).toContain("game-periods");
      expect(page.every((e) => e.page === 205)).toBe(true);
      expect(searchRules(library, "USAH 205").map((e) => e.key)).not.toContain(
        "game-periods",
      );
    });
  });

  it("ranks the named rule before signal guides that mention the same word", async () => {
    await seeded((sql) => {
      const hits = rankRules(
        listRules(sql, boundSets(sql), "reference"),
        "  ICING?  ",
      );
      expect(hits[0]?.title).toBe("Icing");
      expect(hits.map((entry) => entry.title)).toContain(
        "Signals for icing and interference",
      );
    });
  });

  it("knows pim, ejection, sub and gm", async () => {
    await seeded((sql) => {
      const all = listRules(sql, boundSets(sql));
      const keys = (q: string) => searchRules(all, q).map((e) => e.key);
      expect(keys("pim")).toContain("tiebreakers");
      expect(keys("ejection")).toContain("three-penalty-ejection");
      expect(keys("sub")).toContain("unapproved-players");
      expect(keys("gm")).toContain("game-misconduct");
    });
  });
});

describe("values", () => {
  it("validates each key's shape and unsets on null", () => {
    expect(validateValue("major_minimum", { games: 2 })).toBe('{"games":2}');
    expect(validateValue("count_match", true)).toBe("true");
    expect(validateValue("count_match", null)).toBeNull();
    expect(refusal(() => validateValue("major_minimum", { games: 0 }))).toMatch(
      /needs/,
    );
    expect(
      refusal(() => validateValue("major_minimum", { games: 2, extra: 1 })),
    ).toMatch(/needs/);
    expect(refusal(() => validateValue("count_match", "yes"))).toMatch(/needs/);
    expect(
      refusal(() => validateValue("roster_skaters", { min: 30, max: 24 })),
    ).toMatch(/needs/);
    expect(
      refusal(() =>
        validateValue("three_penalty_ladder", {
          steps: [{ occurrence: 3, games: 1 }],
          committeeFrom: 3,
        }),
      ),
    ).toMatch(/needs/);
    expect(refusal(() => validateValue("nope", 1))).toBe(
      "Choose a rule value.",
    );
  });
});

const save = (version: number, over: Record<string, unknown> = {}) => ({
  action: "rule-entry-save",
  setId: khl,
  key: "dues",
  title: "Team dues",
  body: "Edited text.",
  citation: "p.5",
  page: 5,
  leagueDecides: true,
  expectedVersion: version,
  ...over,
});

describe("actions", () => {
  it("edits and restores an entry on a draft, audits both, and leaves the published rules as they were", async () => {
    await seeded((sql) => {
      const draft = drafted(sql);
      act(sql, root, save(0, { setId: draft }));
      const read = (id: string) =>
        sql
          .exec<{ title: string; league_decides: number; version: number }>(
            "SELECT title, league_decides, version FROM rule_entries WHERE rule_set_id = ? AND key = 'dues'",
            id,
          )
          .one();
      expect(read(draft)).toMatchObject({
        title: "Team dues",
        league_decides: 1,
        version: 1,
      });
      expect(read(khl)).toMatchObject({ title: "Dues", version: 0 });
      expect(
        listRules(sql, boundSets(sql)).find((e) => e.key === "dues"),
      ).toMatchObject({ title: "Dues", edited: false });
      act(sql, root, {
        action: "rule-entry-restore",
        setId: draft,
        key: "dues",
        expectedVersion: 1,
      });
      expect(read(draft)).toMatchObject({ title: "Dues", version: 2 });
      expect(
        sql
          .exec<{ subject: string; actor_id: string }>(
            "SELECT subject, actor_id FROM team_audit WHERE subject LIKE 'rule:%' ORDER BY id",
          )
          .toArray(),
      ).toEqual([
        { subject: `rule:${draft}:dues`, actor_id: "admin1" },
        { subject: `rule:${draft}:dues`, actor_id: "admin1" },
      ]);
    });
  });

  it("refuses to edit or restore the published rules", async () => {
    await seeded((sql) => {
      expect(refusal(() => act(sql, root, save(0)))).toBe(
        RULES_PUBLISHED_LOCKED,
      );
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-entry-restore",
            setId: khl,
            key: "dues",
            expectedVersion: 0,
          }),
        ),
      ).toBe(RULES_PUBLISHED_LOCKED);
    });
  });

  it("refuses a stale version, a bad field and anyone but an administrator", async () => {
    await seeded((sql) => {
      const d = { setId: drafted(sql) };
      act(sql, root, save(0, d));
      expect(refusal(() => act(sql, root, save(0, d)))).toBe(
        "This rule changed. Reload and try again.",
      );
      expect(
        refusal(() => act(sql, root, save(1, { ...d, body: "x".repeat(301) }))),
      ).toBe("Text is 1 to 300 characters.");
      expect(refusal(() => act(sql, root, save(1, { ...d, title: "" })))).toBe(
        "Title is 1 to 60 characters.",
      );
      expect(refusal(() => act(sql, root, save(1, { ...d, page: 0 })))).toBe(
        "Page is a number from 1.",
      );
      expect(refusal(() => act(sql, manager, save(1, d)))).toBe(
        "Only an administrator can change the rules.",
      );
      expect(refusal(() => act(sql, member, save(1, d)))).toBe(
        "Only an administrator can change the rules.",
      );
      expect(
        refusal(() =>
          act(sql, member, {
            action: "season-rules",
            season: "khl:9941:1",
            setId: null,
          }),
        ),
      ).toBe("Only a manager can choose a season’s rules.");
    });
  });

  it("sets, corrects and unsets a value, audited", async () => {
    await seeded((sql) => {
      act(sql, root, {
        action: "rule-value-set",
        setId: khl,
        key: "count_match",
        value: true,
        entryKey: "match",
        expectedVersion: 0,
      });
      expect(ruleValue(sql, boundSets(sql), "count_match")).toBe(true);
      act(sql, root, {
        action: "rule-value-set",
        setId: khl,
        key: "major_minimum",
        value: { games: 3 },
        expectedVersion: 0,
      });
      expect(ruleValue(sql, boundSets(sql), "major_minimum")).toEqual({
        games: 3,
      });
      act(sql, root, {
        action: "rule-value-set",
        setId: khl,
        key: "count_match",
        value: null,
        expectedVersion: 1,
      });
      expect(ruleValue(sql, boundSets(sql), "count_match")).toBeNull();
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-value-set",
            setId: khl,
            key: "served_on_forfeit",
            value: true,
            expectedVersion: 0,
          }),
        ),
      ).toBe("Choose the rule this value comes from.");
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-value-set",
            setId: khl,
            key: "major_minimum",
            value: { games: "2" },
            expectedVersion: 1,
          }),
        ),
      ).toMatch(/needs/);
      expect(
        sql
          .exec("SELECT 1 FROM team_audit WHERE subject LIKE 'rule-value:%'")
          .toArray(),
      ).toHaveLength(3);
    });
  });

  it("refuses a stale value edit, a long citation, a copy of an unpublished set and a binding to a retired set or unknown season", async () => {
    await seeded((sql) => {
      season(sql, "1");
      const set = {
        action: "rule-value-set",
        setId: khl,
        key: "count_match",
        value: true,
        entryKey: "match",
      };
      act(sql, root, { ...set, expectedVersion: 0 });
      expect(
        refusal(() => act(sql, root, { ...set, expectedVersion: 0 })),
      ).toBe("This rule changed. Reload and try again.");
      const target = drafted(sql);
      expect(
        refusal(() =>
          act(sql, root, save(0, { setId: target, citation: "x".repeat(81) })),
        ),
      ).toBe("Citation is 1 to 80 characters.");
      const copy = act(sql, root, {
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "rev 1",
      }).setId as string;
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-set-copy",
            setId: copy,
            revisionLabel: "rev 2",
          }),
        ),
      ).toBe("Only the published version can be copied.");
      act(sql, root, {
        action: "rule-set-publish",
        setId: copy,
        expectedVersion: 0,
      });
      expect(
        refusal(() =>
          act(sql, manager, {
            action: "season-rules",
            season: "khl:9941:1",
            setId: khl,
          }),
        ),
      ).toBe("Choose a published version for this league.");
      expect(
        refusal(() =>
          act(sql, manager, {
            action: "season-rules",
            season: "khl:9941:77",
            setId: copy,
          }),
        ),
      ).toBe("Choose a season.");
    });
  });

  it("copies a set as a draft, publishes it and retires the old one", async () => {
    await seeded((sql) => {
      season(sql, "1");
      const copy = act(sql, root, {
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "rev 1/5/2027",
      }).setId as string;
      const row = sql
        .exec<{ state: string; seed: string | null; revision_label: string }>(
          "SELECT state, seed, revision_label FROM rule_sets WHERE id = ?",
          copy,
        )
        .one();
      expect(row).toEqual({
        state: "draft",
        seed: null,
        revision_label: "rev 1/5/2027",
      });
      expect(
        sql
          .exec("SELECT 1 FROM rule_entries WHERE rule_set_id = ?", copy)
          .toArray(),
      ).toHaveLength(KHL_2026_09_15.entries.length);
      expect(
        sql
          .exec("SELECT 1 FROM rule_values WHERE rule_set_id = ?", copy)
          .toArray(),
      ).toHaveLength(20);
      // A draft is not a season's choice and is not what readers see.
      expect(boundSets(sql).league?.id).toBe(khl);
      expect(
        refusal(() =>
          act(sql, manager, {
            action: "season-rules",
            season: "khl:9941:1",
            setId: copy,
          }),
        ),
      ).toBe("Choose a published version for this league.");
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-set-publish",
            setId: copy,
            expectedVersion: 5,
          }),
        ),
      ).toBe("This rule changed. Reload and try again.");
      act(sql, root, {
        action: "rule-set-publish",
        setId: copy,
        expectedVersion: 0,
      });
      expect(boundSets(sql).league?.id).toBe(copy);
      expect(
        sql
          .exec<{ state: string }>(
            "SELECT state FROM rule_sets WHERE id = ?",
            khl,
          )
          .one().state,
      ).toBe("retired");
      expect(refusal(() => act(sql, root, save(0)))).toBe(
        "That version is retired.",
      );
      expect(boundSets(sql).usah?.id).toBe(USAH_2025_29.id);
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-set-copy",
            setId: copy,
            revisionLabel: "",
          }),
        ),
      ).toBe("Revision is 1 to 40 characters.");
    });
  });

  it("serves the reference per tier", async () => {
    await seeded((sql) => {
      const copy = act(sql, root, {
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "rev 1/5/2027",
      }).setId as string;
      const reader = rulesView(sql, member, { q: "appeal" });
      expect(reader.entries.map((e) => e.key)).toContain("appeals");
      expect(reader.values).toEqual([]);
      expect(reader.sets.map((s) => s.id)).not.toContain(copy);
      expect(refusal(() => rulesView(sql, member, { set: copy }))).toBe(
        "Rule set not found.",
      );
      const editor = rulesView(sql, root, { set: copy, topic: "appeals" });
      expect(editor.league?.id).toBe(copy);
      act(sql, root, {
        action: "rule-set-publish",
        setId: copy,
        expectedVersion: 0,
      });
      expect(refusal(() => rulesView(sql, member, { set: khl }))).toBe(
        "Rule set not found.",
      );
      expect(editor.values.length).toBeGreaterThan(20);
      expect(
        new Set(
          editor.entries
            .filter((e) => e.group === "league")
            .map((e) => e.topic),
        ),
      ).toEqual(new Set(["appeals"]));
    });
  });
});

describe("through the Workshop", () => {
  const setup = () =>
    workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "team",
      on: true,
    });
  const copy = (requestId = crypto.randomUUID()) =>
    workshop().submitTeam(admin, {
      requestId,
      action: "rule-set-copy",
      setId: khl,
      revisionLabel: "rev 1/5/2027",
    });

  it("is unreachable while Teams is off", async () => {
    await teamsOff();
    expect(await copy()).toEqual({ error: "Teams are off." });
    expect(await workshop().teamRules(admin, {})).toEqual({
      error: "Teams are off.",
    });
  });

  it("seeds on first read, then writes once per request id and refuses a stale edit", async () => {
    await setup();
    const read = await workshop().teamRules(admin, {});
    if ("error" in read) throw new Error(read.error);
    expect(read.league?.id).toBe(khl);
    expect(read.entries).toHaveLength(
      KHL_2026_09_15.entries.length + USAH_2025_29.entries.length,
    );
    const id = crypto.randomUUID();
    const [first, second] = await Promise.all([copy(id), copy(id)]);
    expect(first).toEqual(second);
    const sets = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql.exec("SELECT 1 FROM rule_sets").toArray().length,
    );
    expect(sets).toBe(3);
    const draft = (first as { result: { setId: string } }).result.setId;
    const edit = (title: string) =>
      workshop().submitTeam(admin, {
        requestId: crypto.randomUUID(),
        action: "rule-entry-save",
        setId: draft,
        key: "dues",
        title,
        body: "Text.",
        citation: "p.5",
        page: 5,
        leagueDecides: false,
        expectedVersion: 0,
      });
    const results = await Promise.all([edit("One"), edit("Two")]);
    expect(results.filter((r) => "error" in r)).toEqual([
      { error: "This rule changed. Reload and try again." },
    ]);
  });

  it("refuses an actor without the tier", async () => {
    await setup();
    const sharpener = { ...admin, id: "100000000000000077", permissions: "0" };
    expect(
      await workshop().submitTeam(sharpener, {
        requestId: crypto.randomUUID(),
        action: "rule-set-copy",
        setId: khl,
        revisionLabel: "x",
      }),
    ).toEqual({ error: "Only an administrator can change the rules." });
  });
});

describe("HTTP", () => {
  async function login() {
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    return signedIn({ id: userId, name: "Skater" });
  }
  it("lets any member read once Teams is on and nothing before", async () => {
    expectLogs("request_failed:input");
    await teamsOff();
    const session = await login();
    const get = (query = "") =>
      SELF.fetch(
        `https://sharpen.example/api/team/rules?guild=${guildId}${query}`,
        {
          headers: { Cookie: session.cookie },
        },
      );
    const off = await get();
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await off.json())).toContain("Teams are off.");
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "team",
      on: true,
    });
    const on = await get("&q=appeal");
    expect(on.status).toBe(200);
    const body = (await on.json()) as {
      entries: { key: string }[];
      canEdit: boolean;
    };
    expect(body.entries.map((e) => e.key)).toContain("appeals");
    expect(body.canEdit).toBe(false);
  });
  it("searches in a player's words for members only, under the usual guards", async () => {
    const session = await login();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "team",
      on: true,
    });
    const ask = (
      body: Record<string, unknown>,
      { cookie = session.cookie, csrf = session.csrf as string | null } = {},
    ) =>
      SELF.fetch(
        `https://sharpen.example/api/team/rules/search?guild=${guildId}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            Origin: "https://sharpen.example",
            "Content-Type": "application/json",
            ...(csrf === null ? {} : { "X-CSRF-Token": csrf }),
          },
          body: JSON.stringify(body),
        },
      );
    const keys = async (body: Record<string, unknown>) => {
      const response = await ask(body);
      expect(response.status).toBe(200);
      return ((await response.json()) as { keys: string[] }).keys;
    };
    const all = await keys({ q: "appeal" });
    const read = await SELF.fetch(
      `https://sharpen.example/api/team/rules?guild=${guildId}`,
      { headers: { Cookie: session.cookie } },
    );
    const { entries } = (await read.json()) as {
      entries: Parameters<typeof ruleKey>[0][] & { topic: string }[];
    };
    const appeals = entries.find((entry) => entry.key === "appeals");
    if (!appeals) throw new Error("The book has no appeals rule.");
    expect(all).toContain(ruleKey(appeals));
    const { topic } = appeals as unknown as { topic: string };
    const narrowed = await keys({ q: "appeal", topic });
    expect(narrowed.length).toBeGreaterThan(0);
    for (const key of narrowed) expect(all).toContain(key);
    for (const q of ["", "   ", "a".repeat(101), 7])
      expect((await ask({ q })).status).toBe(400);
    expect((await ask({ q: "appeal" }, { csrf: null })).status).toBe(403);
    expect((await ask({ q: "appeal" }, { cookie: "" })).status).toBe(401);
    // Signed in, but not in this server.
    vi.setSystemTime(Date.now() + 61_000);
    const stranger = await signedIn({ id: "100000000000000555" });
    outbound.mockImplementation(async (input) =>
      String(input).includes("/members/")
        ? Response.json({ message: "Unknown Member" }, { status: 404 })
        : Response.json({ owner_id: "100000000000000099" }),
    );
    expect(
      (
        await ask(
          { q: "appeal" },
          { cookie: stranger.cookie, csrf: stranger.csrf },
        )
      ).status,
    ).toBe(403);
  });
  it("sits the rule writes behind the Teams gate and the member tier", async () => {
    expectLogs("request_failed:input");
    await teamsOff();
    const session = await login();
    const post = (action: string) =>
      SELF.fetch(`https://sharpen.example/api/team/action?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          action,
          requestId: crypto.randomUUID(),
          setId: khl,
          revisionLabel: "x",
        }),
      });
    expect(
      JSON.stringify(await (await post("rule-set-copy")).json()),
    ).toContain("Teams are off.");
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "team",
      on: true,
    });
    const refused = await post("rule-set-copy");
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await refused.json())).toContain(
      "Only an administrator can change the rules.",
    );
  });
});

describe("the rules in Game Day and the writes behind them", () => {
  const caller = (
    rank: "captain" | "alternate" | "player" | null,
    own: string,
  ) => ({
    rank: (team: string) =>
      (team === own ? (rank ?? "player") : "player") as never,
    manager: false,
  });
  const at = {
    now: Date.parse("2026-12-01T12:00:00Z") / 1000,
    zone: "America/Los_Angeles",
  };
  it("shows a Captain, an Alternate and a manager the published rules, and no one else", async () => {
    await seeded((sql) => {
      sql.exec(
        "INSERT INTO teams (id, name) VALUES ('t1', 'Owls'), ('t2', 'Hawks')",
      );
      const draft = drafted(sql);
      act(sql, root, save(0, { setId: draft, title: "Draft only" }));
      for (const rank of ["captain", "alternate"] as const) {
        const view = gamedayRules(sql, caller(rank, "t1"), "t1", at);
        expect(view.entries.length).toBeGreaterThan(0);
        expect(view.canEdit).toBe(false);
        expect(view.league?.id).toBe(khl);
        expect(view.entries.some((e) => e.title === "Draft only")).toBe(false);
      }
      expect(
        gamedayRules(
          sql,
          { rank: () => "player" as never, manager: true },
          "t1",
          at,
        ).entries.length,
      ).toBeGreaterThan(0);
      for (const denied of [
        gamedayRules.bind(null, sql, caller("player", "t1"), "t1", at),
        gamedayRules.bind(null, sql, caller("captain", "t1"), "t2", at),
        gamedayRules.bind(null, sql, caller("captain", "t1"), "nope", at),
      ])
        expect(() => denied()).toThrow();
    });
  });

  const plays = (sql: SqlStorage, id: string, startsAt: number, them = "t2") =>
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_team_id, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2026-12-05', '20:00', 'Hawks', ?, 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
      them,
    );
  const jersey = (primary: string) => ({
    home: { primary, secondary: "#ffffff" },
    away: { primary: "#ffffff", secondary: primary },
  });
  it("sends the decided numbers with the publication each came from, and the two jerseys of the next game", async () => {
    await seeded((sql) => {
      sql.exec(
        "INSERT INTO teams (id, name, jerseys) VALUES ('t1', 'Owls', ?), ('t2', 'Hawks', ?)",
        JSON.stringify({ jerseyColors: jersey("#112233"), loginJersey: "app" }),
        JSON.stringify({ jerseyColors: jersey("#aa3311"), loginJersey: "app" }),
      );
      const read = () =>
        gamedayRules(sql, caller("captain", "t1"), "t1", at).facts;
      expect(read().claims).toEqual({});

      const usah = boundSets(sql).usah?.id;
      sql.exec(
        "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version) VALUES ('t1', 'khl', '2026-01-01', 'admin1', 1, 1)",
      );
      const { claims } = read();
      expect(claims.penalty_length).toMatchObject({
        set: khl,
        value: { early: { minor: 180 }, late: { minor: 120 } },
      });
      expect(claims.three_penalty_limit?.value.limit).toBe(3);
      expect(claims.playoff_minimum_games?.value).toEqual({
        fallWinter: 8,
        summer: 4,
      });
      // Read from the book the league's own extends.
      expect(claims.start_minimum).toEqual({
        set: usah,
        value: { players: 6 },
      });
      // The league has not decided it.
      expect(claims).not.toHaveProperty("game_misconduct_games");

      sql.exec(`INSERT INTO rule_overrides (rulebook, key, from_date, state, value, schema_version, set_by, set_at, version) VALUES
        ('khl', 'playoff_minimum_games', '2026-11-01', 'value', '{"fallWinter":6,"summer":3}', 1, 'admin1', 1, 1),
        ('khl', 'appeal_days', '2026-11-01', 'unset', NULL, 1, 'admin1', 1, 1)`);
      expect(read().claims.playoff_minimum_games).toEqual({
        set: khl,
        value: { fallWinter: 6, summer: 3 },
      });
      expect(read().claims).not.toHaveProperty("appeal_days");

      expect(read()).toMatchObject({ us: jersey("#112233"), them: null });
      plays(sql, "past", at.now - 86400);
      expect(read().them).toBeNull();
      plays(sql, "next", at.now + 86400);
      expect(read().them).toEqual(jersey("#aa3311"));
    });
  });

  it("reads a player the book of the team that plays next and has one", async () => {
    await seeded((sql) => {
      sql.exec(
        "INSERT INTO teams (id, name) VALUES ('t1', 'Owls'), ('t2', 'Hawks')",
      );
      expect(playerFacts(sql, ["t2", "t1"], at)).toBeNull();
      sql.exec(
        "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version) VALUES ('t1', 'khl', '2026-01-01', 'admin1', 1, 1), ('t2', 'usah', '2026-01-01', 'admin1', 1, 1)",
      );
      expect(playerFacts(sql, ["t2"], at)?.claims).not.toHaveProperty(
        "penalty_length",
      );
      plays(sql, "next", at.now + 86400);
      expect(playerFacts(sql, ["t2", "t1"], at)?.claims).toHaveProperty(
        "penalty_length",
      );
    });
  });

  it("refuses a new version, an edit, a restore and a publish to anyone but an administrator", async () => {
    await seeded((sql) => {
      const draft = drafted(sql);
      const actions = [
        { action: "rule-set-copy", setId: khl, revisionLabel: "x" },
        save(0, { setId: draft }),
        {
          action: "rule-entry-restore",
          setId: draft,
          key: "dues",
          expectedVersion: 0,
        },
        { action: "rule-set-publish", setId: draft, expectedVersion: 0 },
      ];
      for (const who of [manager, member])
        for (const payload of actions)
          expect(refusal(() => act(sql, who, payload))).toBe(
            "Only an administrator can change the rules.",
          );
    });
  });

  it("refuses a stale version on save, restore and publish", async () => {
    await seeded((sql) => {
      const draft = drafted(sql);
      const stale = "This rule changed. Reload and try again.";
      act(sql, root, save(0, { setId: draft }));
      expect(refusal(() => act(sql, root, save(0, { setId: draft })))).toBe(
        stale,
      );
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-entry-restore",
            setId: draft,
            key: "dues",
            expectedVersion: 0,
          }),
        ),
      ).toBe(stale);
      expect(
        refusal(() =>
          act(sql, root, {
            action: "rule-set-publish",
            setId: draft,
            expectedVersion: 9,
          }),
        ),
      ).toBe(stale);
    });
  });

  it("clears the file-changed notice once a version is published after the change", async () => {
    await seeded((sql, storage) => {
      storage.kv.put(fileChangedKey(khl), "newhash");
      const draft = drafted(sql);
      applyRuleAction(
        sql,
        root,
        "admin1",
        { action: "rule-set-publish", setId: draft, expectedVersion: 0 },
        5000,
        storage.kv,
      );
      expect(rulesView(sql, root, {}, storage.kv).fileChanged).toBe(false);
      expect(
        sql
          .exec<{ source_sha256: string }>(
            "SELECT source_sha256 FROM rule_sets WHERE id = ?",
            draft,
          )
          .one().source_sha256,
      ).toBe("newhash");
    });
  });
});
