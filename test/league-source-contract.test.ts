import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { LEAGUE_SOURCE_NAMES } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { MODULES, type Module } from "../src/core/module";
import type { Env } from "../src/env";
import { Profiles } from "../src/profiles";
import type {
  FeedStatus,
  LeagueFeed,
  QueuedRequest,
} from "../src/team/league/feed";
import { leagueJobResponse, runLeagueJobs } from "../src/team/league/jobs";
import { linkAad, linkHash, sealLink } from "../src/team/league/link-secret";
import type {
  Capability,
  FeedRequest,
  FeedResponse,
  Scope,
} from "../src/team/league/provider";
import {
  type LeagueSource,
  leagueSource,
  type Need,
  type ParseCtx,
  type SourceJob,
  type SourceLink,
} from "../src/team/league/source";
import {
  assertPoliteness,
  LEAGUE_SOURCE_IDS,
  LEAGUE_SOURCES,
  type SourceId,
  sourceOf,
} from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import bot from "../web/bot.html?raw";
import { divisionFake } from "./division-fake";
import calendarFixture from "./fixtures/ical/utc.ics?raw";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import ticker from "./fixtures/khl/ticker_api.sample.json?raw";
import { namespace, nextId } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { teamStub } from "./team-stub";

/**
 * L09: the contract every league source passes (design 2.3, 5.5). One suite, run for each source in the registry:
 * a source is covered by being listed in `LEAGUE_SOURCES`, and a listed source with no fixture below fails. Network
 * is blocked and time is the fake clock.
 */

type Parse = { body: string; games: number };
type Fixture = {
  /** Links `identify` reads, each with the target it names; and text it must refuse. */
  links: { input: string; target: LinkTarget }[];
  notLinks: string[];
  /** A link the planning and engine checks run with. */
  link: Omit<SourceLink, "teamId" | "provider">;
  /** The responses `parse` reads: the schedule page and, when the source declares `results`, a results page. */
  schedule: Parse;
  results?: Parse;
};
type LinkTarget = NonNullable<
  ReturnType<NonNullable<LeagueSource["identify"]>>
>;

/** One entry per registered source; the type forces a new source to add its own. */
const FIXTURES: Record<SourceId, Fixture> = {
  khl: {
    links: [
      {
        input: "https://krakenhockeyleague.com/team/20890/home?season=2143",
        target: {
          leagueRef: "9941",
          seasonRef: "2143",
          leagueTeamRef: "20890",
        },
      },
      {
        input: "https://www.krakenhockeyleague.com/team/20890/home?season=2143",
        target: {
          leagueRef: "9941",
          seasonRef: "2143",
          leagueTeamRef: "20890",
        },
      },
    ],
    notLinks: [
      "",
      "not a link",
      "https://example.com/team/20890/home?season=2143",
      "https://krakenhockeyleague.com/team/20890/roster",
    ],
    link: { leagueRef: "9941", seasonRef: "2143", leagueTeamRef: "20890" },
    schedule: { body: schedule, games: 4 },
    results: { body: ticker, games: 5 },
  },
  ical: {
    links: [],
    notLinks: [],
    link: { leagueRef: "cal-fixture", seasonRef: "cal", leagueTeamRef: "team" },
    schedule: { body: calendarFixture, games: 2 },
  },
};

/** A link a person supplies is read from the team's sealed secret; a fixed-host source has none. */
const secretOf =
  (id: string, n = 0) =>
  async () =>
    id === "ical" ? `https://calendar.example.test/team-${n}.ics` : null;

/** The name a per-link source keys a link by: a keyed hash, so it is the same for the same server and link only. */
const linkNameOf = (guild: string) => (url: string) =>
  linkHash(env.LEAGUE_LINK_KEY, guild, url);

const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * HOUR;
const CAPABILITIES: Capability[] = [
  "schedule",
  "results",
  "roster",
  "playerIds",
  "teamIds",
  "logos",
  "rulesFile",
  "sheet",
  "suspensions",
  "playerHome",
  "restricted",
  "divisionStats",
];
const SCOPES: Scope[] = ["off", "schedule", "full"];

const sources = LEAGUE_SOURCE_IDS.map((id) => [id] as const);
const runtime = (id: string) => leagueSource(id) as LeagueSource;
const fixture = (id: string) => FIXTURES[id as SourceId];
const linkOf = (id: string): SourceLink => ({
  teamId: "team",
  provider: id,
  ...fixture(id).link,
});
const ZONE_FOR = (id: string) => sourceOf(id)?.zone ?? "UTC";
const jobOf = (id: string, spec: { kind: string; payload?: object }) =>
  ({
    id: `${id}-job`,
    kind: spec.kind,
    payload: { provider: id, ...fixture(id).link, ...spec.payload },
  }) as SourceJob;
const parseCtx = (id: string) => ({
  link: { ...linkOf(id), zone: ZONE_FOR(id) },
  stage: { get: () => undefined },
});
const response = (key: string, status: number, body = ""): FeedResponse => ({
  key,
  status,
  body,
  fetchedAt: NOW,
  fromCache: false,
});
/** A 200 for the job's own request: the key says which page it answers. */
async function answerOf(id: string, job: SourceJob, body: string) {
  const request = await runtime(id).request(job, {
    scope: "full",
    guildId: "100000000000000001",
    secret: secretOf(id),
    linkName: linkNameOf("100000000000000001"),
  });
  return response(request?.key ?? "", 200, body);
}
/** The needs of the contract, each with the capability a source must declare to be asked for it. */
const NEEDS = (link: SourceLink): [Need, Capability][] => [
  [{ kind: "season", link }, "schedule"],
  [{ kind: "schedule", link, window: "season", upcoming: true }, "schedule"],
  [
    {
      kind: "post",
      link,
      game: { id: "g1", ref: "1", endsAt: 1 },
      round: "h3",
      missing: ["score"],
    },
    "results",
  ],
  [{ kind: "roster", link }, "roster"],
  [{ kind: "logo", link, teamRef: "1", file: "a.png" }, "logos"],
  [
    { kind: "sheet", link, game: { id: "g1", ref: "1" }, round: "final" },
    "sheet",
  ],
  [
    {
      kind: "suspensions",
      link: { ...link, leagueTeamRef: "" },
      run: "daily",
      round: "daily",
      page: 1,
    },
    "suspensions",
  ],
  [{ kind: "rules", link, url: "https://example.test/rules.pdf" }, "rulesFile"],
  [
    { kind: "division", link, divisionRef: "A", week: "w2030-01-07" },
    "divisionStats",
  ],
];

/** What every source that offers a division read passes; also run against the test fake. */
async function divisionReadContract(source: LeagueSource, link: SourceLink) {
  expect(source.divisionStats).toBe(true);
  expect(source.feed.kinds).toContain("division");
  expect(source.feed.schedule).not.toContain("division");
  const specs = source.jobsFor(
    { kind: "division", link, divisionRef: "A", week: "w2030-01-07" },
    { scope: "full" },
  );
  expect(specs.length).toBeGreaterThan(0);
  for (const spec of specs) expect(spec.kind).toBe("division-stats");
  const job = {
    id: "division-job",
    kind: "division-stats",
    payload: {
      ...link,
      divisionRef: "A",
      week: "w2030-01-07",
    },
  } as unknown as SourceJob;
  const request = await source.request(job, {
    scope: "full",
    guildId: "g",
    secret: secretOf(source.id),
    linkName: linkNameOf("g"),
  });
  expect(request?.page).toBe("division");
  expect(request?.ttlMs).toBeGreaterThanOrEqual(7 * 24 * 3600 * 1000);
  if (source.divisionNeighbours) {
    const near = source.divisionNeighbours("B");
    expect(near).toEqual(source.divisionNeighbours("B"));
    expect(near).not.toContain("B");
    expect(new Set(near).size).toBe(near.length);
    if (source.divisionRank && near.length) {
      expect(Number.isFinite(source.divisionRank("B"))).toBe(true);
      for (const division of near)
        expect(Number.isFinite(source.divisionRank(division))).toBe(true);
    }
  }
}

describe("league source contract: the division read, against the test fake", () => {
  it("passes the present-capability checks", async () => {
    await divisionReadContract(divisionFake, {
      teamId: "team",
      provider: divisionFake.id,
      leagueRef: "L1",
      seasonRef: "77",
      leagueTeamRef: "T",
    } as unknown as SourceLink);
  });

  it("returns the division it was asked for", async () => {
    const parsed = divisionFake.parse(
      {
        id: "j",
        kind: "division-stats",
        payload: { divisionRef: "A" },
      } as unknown as SourceJob,
      {
        body: JSON.stringify({ skaters: [], goalies: [], results: [] }),
      } as unknown as FeedResponse,
      {} as ParseCtx,
    );
    expect(parsed.batch?.division?.divisionRef).toBe("A");
  });
});

describe.each(sources)("league source contract: %s", (id) => {
  const source = runtime(id);
  const descriptor = LEAGUE_SOURCES[id as SourceId];

  describe("descriptor", () => {
    it("is registered once, under its own id, with its runtime", () => {
      expect(fixture(id)).toBeDefined();
      expect(source).toBeDefined();
      expect(source.id).toBe(id);
      expect(descriptor.id).toBe(id);
      expect(SOURCE_RUNTIMES[id as SourceId]).toBe(source);
      expect(sourceOf(id)).toBe(descriptor);
      expect(descriptor.name).toBe(LEAGUE_SOURCE_NAMES[id as SourceId]);
      expect(descriptor.name).not.toBe("");
    });

    it("has a lower case id, a zone, a parser version, terms and a bot line", () => {
      expect(id).toMatch(/^[a-z][a-z0-9]*$/);
      expect(() =>
        Temporal.Now.zonedDateTimeISO(descriptor.zone),
      ).not.toThrow();
      expect(Number.isInteger(descriptor.parserVersion)).toBe(true);
      expect(descriptor.parserVersion).toBeGreaterThanOrEqual(1);
      expect(descriptor.terms.note.trim()).not.toBe("");
      expect(["public-pages", "user-supplied"]).toContain(
        descriptor.terms.basis,
      );
      expect(descriptor.auth).toEqual({ kind: "none" });
      expect(["team-url", "calendar-url"]).toContain(descriptor.link);
    });

    it("states its bot line on the bot page", () => {
      expect(descriptor.botLine.trim()).not.toBe("");
      expect(bot).toContain(descriptor.botLine);
    });

    it("has hosts that are https origins of its fixed hosts, or none because every link names its own", () => {
      if ("perLink" in descriptor.hosts) {
        expect(descriptor.hosts.perLink).toBe(true);
        return;
      }
      const { fixed, origin } = descriptor.hosts;
      expect(fixed.length).toBeGreaterThan(0);
      const url = new URL(origin);
      expect(url.protocol).toBe("https:");
      expect(url.pathname).toBe("/");
      expect(fixed).toContain(url.hostname);
      for (const host of fixed) expect(host).toBe(host.toLowerCase());
    });

    it("states positive limits, and a per-link source states no fixed host", () => {
      expect(() => assertPoliteness(id, descriptor.politeness)).not.toThrow();
      const { perServerDay, sourceDay } = descriptor.politeness;
      expect(sourceDay).toBeGreaterThanOrEqual(perServerDay);
    });

    it("declares known capabilities, the schedule scope inside the full one, and the pages they need", () => {
      const schedule = descriptor.scopes.schedule ?? [];
      const full = descriptor.scopes.full ?? [];
      for (const capability of [...schedule, ...full])
        expect(CAPABILITIES).toContain(capability);
      for (const capability of schedule) expect(full).toContain(capability);
      const { feed } = source;
      expect(feed.kinds).toContain("robots");
      for (const kind of [
        ...feed.schedule,
        ...feed.leagueWide,
        ...Object.keys(feed.samples),
        ...(feed.cacheMissing ?? []),
        ...Object.keys(feed.minimumAgeMs ?? {}),
      ])
        expect(feed.kinds).toContain(kind);
      for (const kind of feed.schedule) expect(feed.kinds).toContain(kind);
    });

    it("has a division read only when it says so, at full scope, and never at schedule scope", async () => {
      const schedule = descriptor.scopes.schedule ?? [];
      const full = descriptor.scopes.full ?? [];
      expect(full.includes("divisionStats")).toBe(!!source.divisionStats);
      expect(schedule).not.toContain("divisionStats");
      if (!source.divisionStats) {
        expect(source.divisionNeighbours).toBeUndefined();
        return;
      }
      return divisionReadContract(source, linkOf(id));
    });

    it("has a sheet and uploads only when it says so", () => {
      const full = descriptor.scopes.full ?? [];
      expect(full.includes("sheet")).toBe(!!source.sheet);
      if (source.sheet) {
        expect(source.sheet.prefix).toMatch(/:$/);
        expect(typeof source.sheet.stage).toBe("function");
        expect(typeof source.sheet.compose).toBe("function");
      }
      for (const upload of source.uploads ?? []) {
        expect(upload.id).not.toBe("");
        expect(typeof upload.detect).toBe("function");
      }
    });
  });

  describe("identify", () => {
    it("reads each fixture link and names the stored league reference", () => {
      for (const { input, target } of fixture(id).links) {
        expect(source.identify?.(input)).toEqual(target);
        // By reference: the same season and team name the same target.
        expect(
          source.identify?.({
            seasonRef: target.seasonRef,
            leagueTeamRef: target.leagueTeamRef,
          }),
        ).toEqual(target);
      }
    });

    it("refuses what names no team, without a fetch", () => {
      for (const input of fixture(id).notLinks)
        expect(source.identify?.(input)).toBeNull();
      expect(outbound).not.toHaveBeenCalled();
    });
  });

  describe("capabilities", () => {
    it("asks a source only for what it declares: a missing capability or scope off plans no job", () => {
      for (const scope of SCOPES)
        for (const [need, capability] of NEEDS(linkOf(id))) {
          const declared =
            scope !== "off" &&
            (descriptor.scopes[scope] ?? []).includes(capability);
          const jobs = source.jobsFor(need, { scope });
          if (!declared) expect(jobs).toEqual([]);
        }
    });

    it("plans jobs for what it declares, each reading a page its feed rules know and its scope allows", () => {
      let planned = 0;
      for (const scope of ["schedule", "full"] as const)
        for (const [need, capability] of NEEDS(linkOf(id))) {
          if (!(descriptor.scopes[scope] ?? []).includes(capability)) continue;
          for (const spec of source.jobsFor(need, { scope })) {
            planned++;
            const { page } = source.pageOf({
              kind: spec.kind,
              payload: { ...jobOf(id, spec).payload },
            });
            expect(source.feed.kinds).toContain(page);
            if (scope === "schedule")
              expect(source.feed.schedule).toContain(page);
            expect(spec.key).not.toBe("");
            expect([0, 1, 2, 3, 4, 5]).toContain(spec.cls);
          }
        }
      expect(planned).toBeGreaterThan(0);
    });

    it("plans no job for a capability it leaves out, and no suspension or sheet page at schedule scope", () => {
      for (const [need, capability] of NEEDS(linkOf(id))) {
        if ((descriptor.scopes.full ?? []).includes(capability)) continue;
        expect(source.jobsFor(need, { scope: "full" })).toEqual([]);
      }
      for (const [need, capability] of NEEDS(linkOf(id)))
        if (!(descriptor.scopes.schedule ?? []).includes(capability))
          expect(source.jobsFor(need, { scope: "schedule" })).toEqual([]);
    });

    it("sends requests to its own hosts, for a page its feed rules know", async () => {
      const link = linkOf(id);
      const [need] = NEEDS(link).filter(([n]) => n.kind === "schedule") as [
        [Need, Capability],
      ];
      const [spec] = source.jobsFor(need[0], { scope: "full" });
      expect(spec).toBeDefined();
      const job = jobOf(id, spec as never);
      const request = await source.request(job, {
        scope: "full",
        guildId: "100000000000000001",
        secret: secretOf(id),
        linkName: linkNameOf("100000000000000001"),
      });
      expect(request).not.toBeNull();
      const sent = request as FeedRequest;
      expect(source.feed.kinds).toContain(sent.page);
      expect(source.feed.neverFetched(sent.url)).toBe(false);
      if ("fixed" in descriptor.hosts)
        expect(descriptor.hosts.fixed).toContain(new URL(sent.url).hostname);
    });
  });

  describe("schedule and results", () => {
    it("reads the schedule fixture into games in the link's season", async () => {
      const [need] = NEEDS(linkOf(id)).find(([n]) => n.kind === "schedule") as [
        Need,
        Capability,
      ];
      const [spec] = source.jobsFor(need, { scope: "full" });
      const job = jobOf(id, spec as never);
      const reply = await answerOf(id, job, fixture(id).schedule.body);
      const result = source.parse(job, reply, parseCtx(id));
      expect(result.batch?.games?.length).toBe(fixture(id).schedule.games);
      expect(result.batch?.coverage.season).toBe(fixture(id).link.seasonRef);
      for (const game of result.batch?.games ?? []) {
        expect(game.gameRef).not.toBe("");
        expect(game.localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(game.localTime).toMatch(/^\d{2}:\d{2}$/);
      }
      // Reading the same page twice gives the same records.
      expect(source.parse(job, reply, parseCtx(id)).batch?.games).toEqual(
        result.batch?.games,
      );
    });

    it("reads results when it declares them, and declares them when its fixture holds some", async () => {
      const declared = (descriptor.scopes.full ?? []).includes("results");
      expect(!!fixture(id).results).toBe(declared);
      if (!declared) return;
      const link = linkOf(id);
      const [spec] = source.jobsFor(
        {
          kind: "post",
          link,
          game: { id: "g1", ref: "1", endsAt: 1 },
          round: "h3",
          missing: ["score"],
        },
        { scope: "full" },
      );
      const job = jobOf(id, spec as never);
      const reply = await answerOf(id, job, fixture(id).results?.body ?? "");
      const result = source.parse(job, reply, parseCtx(id));
      expect(result.batch?.games?.length).toBe(fixture(id).results?.games);
    });
  });

  describe("failure kinds", () => {
    it("explains a missing page with a reason or none, never by throwing", () => {
      for (const [need] of NEEDS(linkOf(id)))
        for (const spec of source.jobsFor(need, { scope: "full" })) {
          const reason = source.notFound(jobOf(id, spec));
          expect(reason === null || typeof reason === "string").toBe(true);
          if (typeof reason === "string") expect(reason).not.toBe("");
        }
    });

    it("answers a page it cannot read with a result or an error, never anything else", () => {
      for (const [need] of NEEDS(linkOf(id)))
        for (const spec of source.jobsFor(need, { scope: "full" }))
          for (const body of [
            "",
            "<html>not the page</html>",
            "\u0000\u0001",
          ]) {
            try {
              const result = source.parse(
                jobOf(id, spec),
                response("k", 200, body),
                parseCtx(id),
              );
              expect(typeof result).toBe("object");
              // A batch that read nothing never claims to have read everything it lists.
              for (const game of result.batch?.games ?? [])
                expect(game.gameRef).not.toBe("");
            } catch (error) {
              expect(error).toBeInstanceOf(Error);
            }
          }
      expect(outbound).not.toHaveBeenCalled();
    });
  });
});

it("lists a fixture for every registered source and none for anything else", () => {
  expect(Object.keys(FIXTURES).sort()).toEqual([...LEAGUE_SOURCE_IDS].sort());
  expect(Object.keys(LEAGUE_SOURCE_NAMES).sort()).toEqual(
    [...LEAGUE_SOURCE_IDS].sort(),
  );
  expect(Object.keys(SOURCE_RUNTIMES).sort()).toEqual(
    [...LEAGUE_SOURCE_IDS].sort(),
  );
});

// The engine: what a team's settings and the kill switch let through, and how a response settles a job.
type Engine = {
  core: Core;
  sql: SqlStorage;
  team: string;
  sent: { provider: string; jobId: string; key: string }[];
  link: () => void;
  row: (id: string) => { state: string; last_error: string | null };
};
const status = (fetch: Scope): FeedStatus => ({
  day: "2030-01-01",
  fetch,
  server: { sent: 0, reserve: 0, budget: 200 },
  all: { sent: 0, reserve: 0, budget: 1000 },
  hold: null,
  paused: false,
  disallowed: [],
  robotsReadAt: 0,
});
let sequence = 0;
async function inServer(
  id: string,
  fetch: string,
  run: (engine: Engine) => Promise<void> | void,
) {
  const stub = namespace().getByName(`league-contract-${sequence++}`);
  await runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    const sent: Engine["sent"] = [];
    const feed = (provider: string) =>
      ({
        request: async (_guild: string, jobId: string, req: FeedRequest) => {
          sent.push({ provider, jobId, key: req.key });
        },
        reserve: async () => {},
        scope: async () => {},
        forget: async () => {},
        status: async () => status(fetch as Scope),
      }) as unknown as NonNullable<Core["league"]>["feed"] extends (
        ...args: never
      ) => infer R
        ? R
        : never;
    const core: Core = {
      storage: state.storage,
      env: env as unknown as NonNullable<Core["env"]>,
      league: { guildId: "100000000000000001", fetch, feed },
    };
    const link = fixture(id).link;
    // A link a person supplies is stored sealed, bound to its team.
    const sealed = (await secretOf(id)())
      ? await sealLink(
          env.LEAGUE_LINK_KEY,
          (await secretOf(id)()) as string,
          linkAad(team, id),
        )
      : null;
    await run({
      core,
      sql,
      team,
      sent,
      link: () => {
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, ?, ?, ?, ?, 'm', ?, 'auto')",
          team,
          id,
          link.leagueRef,
          link.seasonRef,
          link.leagueTeamRef,
          s(NOW),
        );
        sql.exec(
          "INSERT INTO team_league_sources (team_id, source, set_by, set_at, secret, secret_iv) VALUES (?, ?, 'm', 0, ?, ?) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source, secret = excluded.secret, secret_iv = excluded.secret_iv",
          team,
          id,
          sealed?.secret ?? null,
          sealed?.iv ?? null,
        );
      },
      row: (jobId) =>
        sql
          .exec<{ state: string; last_error: string | null }>(
            "SELECT state, last_error FROM league_jobs WHERE id = ?",
            jobId,
          )
          .one(),
    });
  });
}

describe.each(sources)("league source engine rules: %s", (id) => {
  it("plans and sends for a linked team", async () => {
    await inServer(id, "full", async (engine) => {
      engine.link();
      await runLeagueJobs(engine.core, NOW);
      expect(engine.sent.length).toBeGreaterThan(0);
      for (const one of engine.sent) expect(one.provider).toBe(id);
    });
  });

  it("sends nothing when the kill switch is off", async () => {
    await inServer(id, "off", async (engine) => {
      engine.link();
      await runLeagueJobs(engine.core, NOW);
      expect(engine.sent).toEqual([]);
      expect(
        engine.sql.exec("SELECT COUNT(*) AS n FROM league_jobs").one().n,
      ).toBe(0);
    });
  });

  it("sends nothing for a team set to None", async () => {
    await inServer(id, "full", async (engine) => {
      engine.link();
      engine.sql.exec("UPDATE team_league_sources SET source = 'none'");
      await runLeagueJobs(engine.core, NOW);
      expect(engine.sent).toEqual([]);
      expect(
        engine.sql.exec("SELECT COUNT(*) AS n FROM league_jobs").one().n,
      ).toBe(0);
    });
  });

  it("sends nothing for a team that chose no source", async () => {
    await inServer(id, "full", async (engine) => {
      engine.link();
      engine.sql.exec("DELETE FROM team_league_sources");
      await runLeagueJobs(engine.core, NOW);
      expect(engine.sent).toEqual([]);
    });
  });

  it("settles a response by its kind: a page that is gone, a server error, a refusal", async () => {
    await inServer(id, "full", async (engine) => {
      engine.link();
      await runLeagueJobs(engine.core, NOW);
      const [first] = engine.sent;
      expect(first).toBeDefined();
      const { jobId, key } = first as Engine["sent"][number];
      const stored = engine.sql
        .exec<{ kind: string; payload: string }>(
          "SELECT kind, payload FROM league_jobs WHERE id = ?",
          jobId,
        )
        .one();
      const reason = runtime(id).notFound({
        id: jobId,
        kind: stored.kind,
        payload: JSON.parse(stored.payload),
      });
      const answer = (reply: FeedResponse) => {
        engine.sql.exec(
          "UPDATE league_jobs SET state = 'waiting', request_key = ? WHERE id = ?",
          key,
          jobId,
        );
        engine.core.storage.transactionSync(() =>
          leagueJobResponse(engine.core, jobId, reply, s(NOW)),
        );
        return engine.row(jobId);
      };
      // 404: settled with the source's reason, or a failure that retries.
      const gone = answer(response(key, 404));
      if (reason === null) {
        expect(gone.state).toBe("due");
        expect(gone.last_error).toBe("status 404");
      } else expect(gone).toEqual({ state: "done", last_error: reason });
      // A server error is a failure that retries.
      expect(answer(response(key, 503))).toEqual({
        state: "due",
        last_error: "status 503",
      });
      // The feed's refusals skip the job: nothing was fetched, nothing failed.
      for (const refused of ["disallowed", "scope", "budget"] as const)
        expect(answer({ ...response(key, 0), refused })).toEqual({
          state: "skipped",
          last_error: refused,
        });
    });
  });
});

// The feed: robots.txt, spacing and budgets come from the descriptor, and the kill switches stop every fetch.
const received: { guild: string; jobId: string; response: FeedResponse }[] = [];
const receiver: Module = {
  id: "team",
  migrations: [],
  enabled: () => true,
  owns: () => false,
  route: () => ({}),
  posts: {},
  wake: () => [],
  tick: async () => {},
  league: (core, jobId, reply) => {
    received.push({
      guild: core.storage.kv.get<string>("guild") ?? "",
      jobId,
      response: reply,
    });
  },
};
const stubbed = MODULES.includes(teamStub);
beforeAll(() => {
  if (stubbed) MODULES.splice(MODULES.indexOf(teamStub), 1);
  MODULES.push(receiver);
});
afterAll(() => {
  MODULES.splice(MODULES.indexOf(receiver), 1);
  if (stubbed) MODULES.push(teamStub);
});

const site = {
  calls: [] as { url: string; at: number }[],
  robots: "User-agent: *\nAllow: /\n",
};
beforeEach(() => {
  received.length = 0;
  site.calls = [];
  site.robots = "User-agent: *\nAllow: /\n";
  outbound.mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    // A link a person supplies is looked up over DNS-over-HTTPS first: a public address, never a page.
    if (new URL(url).hostname === "cloudflare-dns.com")
      return Response.json(
        new URL(url).searchParams.get("type") === "A"
          ? { Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] }
          : { Status: 0 },
      );
    site.calls.push({ url, at: Date.now() });
    return new URL(url).pathname === "/robots.txt"
      ? new Response(site.robots)
      : new Response("date,home,away\n", { headers: { ETag: '"v1"' } });
  });
});
const pages = () =>
  site.calls.filter((call) => !call.url.endsWith("/robots.txt"));
const feedOf = (id: string) =>
  env.LEAGUE_FEEDS.getByName(id) as DurableObjectStub<LeagueFeed>;
const setEnv = (id: string, values: Partial<Env>) =>
  runInDurableObject(feedOf(id), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
/** The servers a per-link source may serve: it fetches only for a server a platform operator allowed. */
const allowed: string[] = [];
const allow = async () => {
  for (const [id] of sources)
    if (!("fixed" in LEAGUE_SOURCES[id].hosts))
      await setEnv(id, { LEAGUE_URL_SERVERS: allowed.join(" ") });
};
async function server(): Promise<string> {
  const guild = nextId();
  allowed.push(guild);
  await allow();
  await runInDurableObject(env.WORKSHOPS.getByName(guild), (_i, state) =>
    state.storage.kv.put("guild", guild),
  );
  return guild;
}
/** The schedule request of the source's fixture link, made different for the nth: only the team changes. */
async function requestOf(
  id: string,
  guild: string,
  n: number,
  cls: QueuedRequest["cls"] = 5,
): Promise<QueuedRequest> {
  const source = runtime(id);
  const need: Need = {
    kind: "schedule",
    link: { ...linkOf(id), leagueTeamRef: `${9000 + n}` },
    window: "season",
    upcoming: true,
  };
  const [spec] = source.jobsFor(need, { scope: "full" });
  const job = {
    id: `${id}-feed-${n}`,
    kind: (spec as { kind: string }).kind,
    payload: {
      provider: id,
      ...fixture(id).link,
      leagueTeamRef: `${9000 + n}`,
      ...(spec as { payload?: object }).payload,
    },
  } as SourceJob;
  const request = await source.request(job, {
    scope: "full",
    guildId: guild,
    secret: secretOf(id, n),
    linkName: linkNameOf(guild),
  });
  return { ...(request as FeedRequest), cls };
}
const alarmAt = (id: string) =>
  runInDurableObject(feedOf(id), (_i, state) => state.storage.getAlarm());
async function drain(id: string, until = Date.now() + DAY) {
  for (let i = 0; i < 400; i++) {
    const at = await alarmAt(id);
    if (at === null || at > until) return;
    if (at > Date.now()) vi.setSystemTime(at);
    await runDurableObjectAlarm(feedOf(id));
  }
  throw new Error("The feed never settled");
}
const answers = (guild: string) =>
  received.filter((item) => item.guild === guild).map((item) => item.response);

describe.each(sources)("league source feed rules: %s", (id) => {
  const descriptor = LEAGUE_SOURCES[id as SourceId];

  it("fetches only the source's own hosts, with robots.txt read first", async () => {
    const guild = await server();
    const request = await requestOf(id, guild, 1);
    await feedOf(id).request(guild, "job-1", request);
    await drain(id);
    expect(pages()).toHaveLength(1);
    expect(site.calls[0]?.url.endsWith("/robots.txt")).toBe(true);
    if ("fixed" in descriptor.hosts) {
      const fixed = descriptor.hosts.fixed;
      for (const call of site.calls)
        expect(fixed).toContain(new URL(call.url).hostname);
    }
  });

  it("refuses a page robots.txt disallows and never fetches it", async () => {
    site.robots = "User-agent: *\nDisallow: /\n";
    const guild = await server();
    await feedOf(id).request(guild, "job-1", await requestOf(id, guild, 1));
    await drain(id);
    expect(pages()).toEqual([]);
    expect(answers(guild)).toMatchObject([
      { status: 0, refused: "disallowed" },
    ]);
  });

  it("honours the SharpenBot group of robots.txt over the general one", async () => {
    site.robots =
      "User-agent: *\nDisallow: /\n\nUser-agent: SharpenBot\nAllow: /\n";
    const guild = await server();
    await feedOf(id).request(guild, "job-1", await requestOf(id, guild, 1));
    await drain(id);
    expect(pages()).toHaveLength(1);
  });

  it("spaces its fetches by the descriptor's minimum gap", async () => {
    const guild = await server();
    for (const n of [1, 2, 3])
      await feedOf(id).request(
        guild,
        `job-${n}`,
        await requestOf(id, guild, n),
      );
    await drain(id);
    const fetched = pages();
    expect(fetched).toHaveLength(3);
    for (const [i, call] of fetched.slice(1).entries())
      expect(call.at - (fetched[i]?.at ?? 0)).toBeGreaterThanOrEqual(
        descriptor.politeness.minGapMs,
      );
  });

  it("states the descriptor's budgets, and the environment can only lower them", async () => {
    const guild = await server();
    const own = descriptor.politeness;
    expect(await feedOf(id).status(guild)).toMatchObject({
      fetch: "full",
      server: { budget: own.perServerDay },
      all: { budget: own.sourceDay },
    });
    await setEnv(id, {
      LEAGUE_DAILY_BUDGET: String(own.perServerDay + 500),
      LEAGUE_GLOBAL_BUDGET: String(own.sourceDay + 500),
    });
    expect(await feedOf(id).status(guild)).toMatchObject({
      server: { budget: own.perServerDay },
      all: { budget: own.sourceDay },
    });
    await setEnv(id, { LEAGUE_DAILY_BUDGET: "2", LEAGUE_GLOBAL_BUDGET: "3" });
    expect(await feedOf(id).status(guild)).toMatchObject({
      server: { budget: 2 },
      all: { budget: 3 },
    });
  });

  it("stops at its budget: the request over it is refused and not fetched", async () => {
    expectLogs("league_budget");
    // A link's own robots.txt is read for the server that asked, so it is part of that server's budget.
    await setEnv(id, {
      LEAGUE_DAILY_BUDGET: "fixed" in descriptor.hosts ? "2" : "3",
    });
    const guild = await server();
    for (const n of [1, 2, 3])
      await feedOf(id).request(
        guild,
        `job-${n}`,
        await requestOf(id, guild, n, 4),
      );
    await drain(id, Date.now() + HOUR);
    expect(pages()).toHaveLength(2);
    expect(answers(guild).map((reply) => reply.refused)).toEqual([
      undefined,
      undefined,
      "budget",
    ]);
  });

  it("fetches nothing when LEAGUE_FETCH is off", async () => {
    const guild = await server();
    await feedOf(id).request(guild, "job-1", await requestOf(id, guild, 1));
    await setEnv(id, { LEAGUE_FETCH: "off" });
    await feedOf(id).request(guild, "job-2", await requestOf(id, guild, 2));
    await drain(id);
    expect(outbound).not.toHaveBeenCalled();
    expect(answers(guild).map((reply) => reply.refused)).toEqual([
      "scope",
      "scope",
    ]);
    expect((await feedOf(id).status(guild)).fetch).toBe("off");
  });

  it("fetches nothing when LEAGUE_SOURCES_OFF names it, however it is written, and only it", async () => {
    const guild = await server();
    await setEnv(id, { LEAGUE_SOURCES_OFF: ` other , ${id.toUpperCase()} ` });
    await feedOf(id).request(guild, "job-1", await requestOf(id, guild, 1));
    await drain(id);
    expect(outbound).not.toHaveBeenCalled();
    expect(answers(guild)).toMatchObject([{ status: 0, refused: "scope" }]);
    expect((await feedOf(id).status(guild)).fetch).toBe("off");
    await setEnv(id, { LEAGUE_SOURCES_OFF: "other" });
    expect((await feedOf(id).status(guild)).fetch).toBe("full");
  });

  it("keeps its spacing and its queue across a restart", async () => {
    const guild = await server();
    await feedOf(id).request(guild, "job-1", await requestOf(id, guild, 1));
    await feedOf(id).request(guild, "job-2", await requestOf(id, guild, 2));
    await evictDurableObject(feedOf(id));
    await allow();
    await drain(id);
    expect(pages()).toHaveLength(2);
    expect(answers(guild)).toHaveLength(2);
  });
});
