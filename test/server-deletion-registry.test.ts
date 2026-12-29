import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { expect, it } from "vitest";
import config from "../cloudflare.config.ts?raw";
import type { Env } from "../src/env";
import { FILM_FOLDERS } from "../src/server-deletion";
import { namespace } from "./helpers";

/**
 * Everything that holds a server's id is named here with what a server's deletion does to it
 * (src/server-deletion.ts). A new place fails this test until the deletion takes care of it.
 */
const env = bindings as unknown as Env;
const read = (files: Record<string, unknown>) =>
  Object.entries(files) as [string, string][];
const sources = read(
  import.meta.glob("../src/**/*.{ts,tsx}", {
    eager: true,
    query: "?raw",
    import: "default",
  }),
);
const accounts = read(
  import.meta.glob("../migrations/accounts/*.sql", {
    eager: true,
    query: "?raw",
    import: "default",
  }),
);

/** Tables with a server id, by class. */
const PLACES: Record<string, Record<string, string>> = {
  Workshop: {
    label_routes: "rows deleted",
    platform_servers: "name, icon and summary cleared, marked deleted",
    platform_audit: "stays",
    platform_deletions: "the trace",
    platform_credits: "kept for the books",
    platform_who_comes: "row deleted",
  },
  // Its own store of made-up servers; nothing of a real one.
  ReviewWorkshop: {},
  EquipmentPool: {
    members: "row deleted",
    notifications: "row deleted",
  },
  LeagueFeed: {
    queue: "rows deleted",
    deliveries: "rows deleted",
    budget: "rows deleted",
    reserves: "rows deleted",
    servers: "row deleted",
  },
  RinkFeed: {
    interest: "rows deleted",
    interest_servers: "row deleted",
    game_teams: "rows deleted",
    team_lookups: "id cleared",
  },
  // Known by a person's Discord id; keeps no server.
  AskLedger: {},
  // Known by the job's name; stopped, and released by the coordinator.
  HoneRunner: {},
  HoneCoordinator: {},
  // Known by sheet and start: film of public games, and no server.
  HoneSaver: {},
};
const SERVER_ID =
  /^(?:guild|server|owner_guild|source_guild|target_guild)_?id$/i;

const placesOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, (_, { storage: { sql } }) =>
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '*_cf_*'",
      )
      .toArray()
      .map(({ name }) => name)
      .filter((name) =>
        sql
          .exec<{ name: string }>(`PRAGMA table_info("${name}")`)
          .toArray()
          .some((column) => SERVER_ID.test(column.name)),
      )
      .sort(),
  );

it("names every Durable Object class", () => {
  const classes = [
    ...config.matchAll(/^\s*(\w+): exports\.durableObject\(/gm),
  ].map((match) => match[1]);
  expect(classes.sort()).toEqual(Object.keys(PLACES).sort());
});

it("names every table that holds a server's id", async () => {
  const stubs: Record<string, DurableObjectStub> = {
    Workshop: namespace().getByName("member-directory"),
    EquipmentPool: env.EQUIPMENT_POOLS.getByName("registry"),
    LeagueFeed: env.LEAGUE_FEEDS.getByName("daysmart"),
    RinkFeed: env.RINK_FEEDS.getByName("registry"),
    AskLedger: env.ASK_LEDGERS.getByName("registry"),
    HoneRunner: env.HONE_RUNNERS.getByName("registry"),
    HoneCoordinator: env.HONE_COORDINATOR.getByName("registry"),
    HoneSaver: env.HONE_SAVER.getByName("registry"),
  };
  for (const [name, stub] of Object.entries(stubs))
    expect(await placesOf(stub), name).toEqual(
      Object.keys(PLACES[name] ?? {}).sort(),
    );
});

it("names every folder of the film bucket", () => {
  const folders = new Set(
    sources.flatMap(([, text]) =>
      [...text.matchAll(/`([\w-]+)\/\$\{keyOf\(/g)].map((match) => match[1]),
    ),
  );
  expect([...folders].sort()).toEqual([...FILM_FOLDERS].sort());
  // Known by the job's runner, not by the team: stopping the job ends its lease, and that deletes the folder.
  const ofJobs = sources.flatMap(([, text]) =>
    [...text.matchAll(/`([\w-]+)\/\$\{this\.#holder\.id\}/g)].map(
      (match) => match[1],
    ),
  );
  expect(ofJobs).toEqual(["lease"]);
  // Whoever uses the bucket writes under one of those folders.
  expect(
    sources
      .filter(([, text]) => /\bHONE_FILM\b/.test(text))
      .map(([path]) => path.replace("../", ""))
      .sort(),
  ).toEqual([
    "src/coaching-routes.ts",
    "src/server-deletion.ts",
    "src/team/coaching/places/doors.ts",
    "src/team/coaching/ratings-send.ts",
    // A film read again: a folder of its own within its replay.
    "src/team/coaching/record/again-work.ts",
    "src/team/coaching/record/again.ts",
    "src/team/coaching/record/body-work.ts",
    "src/team/coaching/record/goals.ts",
    "src/team/coaching/runner.ts",
    // A scouted game's record, among the replays.
    "src/team/coaching/scout-run.ts",
    "src/team/coaching/uploads.ts",
    "src/team/coaching/video-service.ts",
    "src/workshop.ts",
  ]);
});

it("names every accounts table that holds a server's id", () => {
  const tables = accounts.flatMap(([, text]) =>
    text
      .split(";")
      .filter((statement) => /\b(?:guild|server)_?id\b/i.test(statement))
      .map(
        (statement) =>
          /\btable (?:if not exists )?"?(\w+)/i.exec(statement)?.[1],
      ),
  );
  // A person's own account history stays with the account.
  expect([...new Set(tables)]).toEqual(["account_events"]);
});
