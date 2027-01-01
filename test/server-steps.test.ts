import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { sha256Hex } from "../src/sha256";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import landed from "./fixtures/server-steps.json";
import { namespace } from "./helpers";

const LISTS: [module: string, steps: Migration[]][] = [
  ["core", CORE_MIGRATIONS],
  ["team", TEAM_SCHEMA_MIGRATIONS],
  ["stick-puck", STICK_PUCK_MIGRATIONS],
];
const plain = (text: string) =>
  text
    .replace(/--[^\n]*/g, "")
    .replace(/\bIF NOT EXISTS\b/gi, "")
    .replace(/["\s]+/g, " ")
    .replace(/ ?([(),;]) ?/g, "$1")
    .trim();

/** A table's columns and rules, split at the commas between them. */
function parts(create: string) {
  const body = create.slice(create.indexOf("(") + 1, create.lastIndexOf(")"));
  const found = [""];
  const rest = create.slice(create.lastIndexOf(")") + 1);
  let depth = 0;
  for (const c of body) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && !depth) found.push("");
    else found[found.length - 1] += c;
  }
  return rest ? [...found, rest] : found;
}

/** Every column, rule, index, trigger and view, one line each. */
function shape(sql: SqlStorage) {
  const lines = new Set<string>();
  for (const { type, name, sql: create } of sql
    .exec<{ type: string; name: string; sql: string | null }>(
      "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
    )
    .toArray()) {
    const text = plain(create ?? "");
    if (type === "table")
      for (const part of parts(text)) lines.add(`${name}: ${part.trim()}`);
    else lines.add(`${type} ${name} ${text}`);
  }
  return lines;
}

/**
 * A step's own code, without the numbers the test build gives its imports. An
 * update of the build tools can change it with no step touched: compare the
 * step's own lines with main before taking a new number.
 */
const source = (step: Migration) =>
  step.run
    .toString()
    .replace(/__vi\w*?_import_\d+__\./g, "")
    .replace(/\s+/g, " ");

/**
 * What each step did to an empty server's tables. A step that changes rows
 * alone leaves them as they were, so its own code stands in.
 */
function effects(storage: DurableObjectStorage) {
  const found: Record<string, string> = {};
  let before = new Set<string>();
  for (const [module, steps] of LISTS)
    for (const [index, step] of steps.entries()) {
      runMigrations(storage, steps.slice(0, index + 1), module);
      const after = shape(storage.sql);
      const changed = [
        ...[...before].filter((line) => !after.has(line)).map((l) => `-${l}`),
        ...[...after].filter((line) => !before.has(line)).map((l) => `+${l}`),
      ].sort();
      found[step.name] = sha256Hex(
        new TextEncoder().encode(changed.join("\n") || source(step)),
      ).slice(0, 12);
      before = after;
    }
  return found;
}

describe("the steps that build a server's tables", () => {
  it("keeps every step as it was when servers ran it", async () => {
    const found = await runInDurableObject(
      namespace().getByName("server-steps"),
      async (_, state) => {
        await state.storage.deleteAll();
        return effects(state.storage);
      },
    );
    const known: Record<string, string> = landed;
    expect(
      Object.keys(known).filter(
        (name) => name in found && found[name] !== known[name],
      ),
      "Servers have run these steps and never run them again. Put them back and add a new step with the change.",
    ).toEqual([]);
    expect(
      // A name with a list in it gives way to the name with the next list.
      Object.keys(known).filter(
        (name) => !(name in found) && !name.includes(":"),
      ),
      "Servers have run these steps. Keep them.",
    ).toEqual([]);
    expect(
      Object.fromEntries(
        Object.entries(found).filter(([name]) => !(name in known)),
      ),
      "Add these new steps to test/fixtures/server-steps.json.",
    ).toEqual({});
  });

  it("brings a server from before these two columns to today's tables", async () => {
    const server = namespace().getByName("before-two-columns");
    const today = await runInDurableObject(server, (_, { storage }) => {
      const all = shape(storage.sql);
      storage.sql.exec("ALTER TABLE hone_clips DROP COLUMN stills");
      storage.sql.exec("ALTER TABLE skate_labels DROP COLUMN published_at");
      storage.sql.exec(
        "DELETE FROM _migrations WHERE name IN ('team-0077-clip-stills', 'core-0021-label-published')",
      );
      expect(shape(storage.sql).size).toBe(all.size - 2);
      return [...all].sort();
    });
    await evictDurableObject(server);
    await runInDurableObject(server, (_, { storage }) =>
      expect([...shape(storage.sql)].sort()).toEqual(today),
    );
  });

  it("drops the unused film columns and keeps the rows", async () => {
    const step = "team-0105-unused-film-columns";
    const server = namespace().getByName("before-unused-film-columns");
    const rows = (sql: SqlStorage) => [
      sql.exec("SELECT * FROM hone_budget_months").toArray(),
      sql.exec("SELECT * FROM hone_budget_staging").toArray(),
      sql.exec("SELECT * FROM hone_options").toArray(),
    ];
    await runInDurableObject(server, async (_, { storage }) => {
      await storage.deleteAll();
      for (const [module, steps] of LISTS)
        runMigrations(
          storage,
          steps.filter((s) => s.name !== step),
          module,
        );
      storage.sql.exec("INSERT INTO teams(id,name) VALUES('t','T')");
      storage.sql.exec(
        `INSERT INTO hone_budget_months VALUES('t','2030-06','{"verified":false}');
        INSERT INTO hone_budget_staging VALUES('file','t','2030-06','request','own',123,'open');
        INSERT INTO hone_options(team_id,data,revision,updated,actor) VALUES('t','{"disabled":[]}',2,1,'x')`,
      );
    });
    const kept = [
      [{ team_id: "t", month: "2030-06" }],
      [expect.objectContaining({ id: "file", micros: 123 })],
      [{ team_id: "t", data: '{"disabled":[]}', revision: 2, actor: "x" }],
    ];
    await evictDurableObject(server);
    await runInDurableObject(server, (_, { storage }) =>
      expect(rows(storage.sql)).toEqual(kept),
    );
    // Run again after a restart, as when its mark was lost.
    await runInDurableObject(server, (_, { storage }) => {
      storage.sql.exec("DELETE FROM _migrations WHERE name=?", step);
    });
    await evictDurableObject(server);
    await runInDurableObject(server, (_, { storage }) =>
      expect(rows(storage.sql)).toEqual(kept),
    );
  });

  it("turns link times kept in seconds into milliseconds, once", async () => {
    const step = "team-0132-link-times";
    const server = namespace().getByName("before-link-times");
    const times = (sql: SqlStorage) =>
      sql
        .exec<{ confirmed_at: number }>(
          "SELECT confirmed_at FROM team_league_links ORDER BY season_ref",
        )
        .toArray()
        .map((row) => row.confirmed_at);
    const again = async () => {
      // Run again after a restart, as when its mark was lost.
      await runInDurableObject(server, (_, { storage }) => {
        storage.sql.exec("DELETE FROM _migrations WHERE name=?", step);
      });
      await evictDurableObject(server);
      return runInDurableObject(server, (_, { storage }) => times(storage.sql));
    };
    await runInDurableObject(server, (_, { storage }) => {
      storage.sql.exec("INSERT INTO teams(id,name) VALUES('t','T')");
      for (const [season, at] of [
        ["1", 1_800_000_000],
        ["2", 1_800_000_000_123],
      ])
        storage.sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', 'khl', '1', ?, '1', 'm', ?)",
          season,
          at,
        );
    });
    const kept = [1_800_000_000_000, 1_800_000_000_123];
    expect(await again()).toEqual(kept);
    expect(await again()).toEqual(kept);
  });

  it("keeps a league link current over a calendar link left behind", async () => {
    const server = namespace().getByName("before-link-times-calendar");
    await runInDurableObject(server, (_, { storage }) => {
      storage.sql.exec("INSERT INTO teams(id,name) VALUES('t','T')");
      // Linked by hand, then a calendar, then the league again: the calendar link stayed, in seconds.
      for (const [provider, at] of [
        ["khl", 1_800_000_000_123],
        ["ical", 1_800_000_100],
      ])
        storage.sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', ?, '1', '1', '1', 'm', ?)",
          provider,
          at,
        );
      storage.sql.exec(
        "UPDATE team_league_sources SET source='khl' WHERE team_id='t'",
      );
      storage.sql.exec(
        "DELETE FROM _migrations WHERE name='team-0132-link-times'",
      );
    });
    await evictDurableObject(server);
    await runInDurableObject(server, (_, { storage }) => {
      expect(
        storage.sql
          .exec(
            "SELECT provider, confirmed_at FROM team_league_links ORDER BY confirmed_at DESC",
          )
          .toArray(),
      ).toEqual([
        { provider: "khl", confirmed_at: 1_800_000_000_123 },
        { provider: "ical", confirmed_at: 1_800_000_000_122 },
      ]);
    });
  });

  it("brings a server from before the film numbers to a new server's tables", async () => {
    const fresh = await runInDurableObject(
      namespace().getByName("new-server"),
      (_, { storage }) => [...shape(storage.sql)].sort(),
    );
    const server = namespace().getByName("before-film-numbers");
    await runInDurableObject(server, async (_, { storage }) => {
      await storage.deleteAll();
      for (const [module, steps] of LISTS)
        runMigrations(
          storage,
          // The later steps change tables of this one.
          steps.filter(
            (step) =>
              ![
                "team-0103-film-numbers",
                "team-0104-number-fixes",
                "team-0106-film-revision",
                "team-0107-hone-bodies",
                "team-0108-film-names",
                "team-0116-hone-waits",
                "team-0119-hone-makings",
                "team-0120-hone-again",
                "team-0125-hone-again-busy",
                "team-0127-goal-moments",
                "team-0130-goals-by-final",
              ].includes(step.name),
          ),
          module,
        );
      expect([...shape(storage.sql)].sort()).not.toEqual(fresh);
    });
    await evictDurableObject(server);
    await runInDurableObject(server, (_, { storage }) =>
      expect([...shape(storage.sql)].sort()).toEqual(fresh),
    );
  });
});
