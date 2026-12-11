import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
} from "../src/team/league/jobs";
import type { FeedResponse } from "../src/team/league/provider";
import { fileChangedKey } from "../src/team/league/rules-file";
import { sha256Hex } from "../src/team/league/util";
import { rulesView } from "../src/team/rules/api";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const WEEK = 7 * 24 * 60 * 60 * 1000;
const s = (ms: number) => Math.floor(ms / 1000);
const FILE = "https://krakenhockeyleague.com/files/rules.pdf";
const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const PUBLISHED = "%PDF-1.7 published rules";
const hashOf = (text: string) => sha256Hex(bytesOf(text));

type Sent = { jobId: string; key: string; page: string; url?: string };
let sequence = 0;

async function inServer<T>(
  run: (ctx: {
    core: Core;
    sql: SqlStorage;
    sent: Sent[];
    disallowed: FeedStatus["disallowed"];
    restart: () => void;
    jobs: () => { id: string; state: string; kind: string }[];
    answer: (sent: Sent, body: string, ms: number, status?: number) => void;
  }) => Promise<T> | T,
): Promise<T> {
  const stub = namespace().getByName(`league-rules-file-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', '9941', '77', '990001', 'm', ?, 'auto')",
      team,
      s(NOW),
    );
    const sent: Sent[] = [];
    const disallowed: FeedStatus["disallowed"] = [];
    const status = (): FeedStatus => ({
      day: "2030-01-01",
      fetch: "full",
      server: { sent: 0, reserve: 0, budget: 200 },
      all: { sent: 0, reserve: 0, budget: 1000 },
      hold: null,
      paused: false,
      disallowed: [...disallowed],
      robotsReadAt: 0,
    });
    // A restart is a new port over the same storage: nothing is kept but the rows.
    const port = (): LeaguePort => {
      const feed = {
        request: async (_guild: string, jobId: string, request: Sent) => {
          sent.push({
            jobId,
            key: request.key,
            page: request.page,
            url: request.url,
          });
        },
        reserve: async () => {},
        scope: async () => {},
        forget: async () => {},
        status: async () => status(),
      } as unknown as Pick<
        LeagueFeed,
        "request" | "reserve" | "scope" | "status" | "image" | "forget"
      >;
      return { guildId: "g", fetch: "full", feed: () => feed };
    };
    const core: Core = { storage: state.storage, league: port() };
    return run({
      core,
      sql,
      sent,
      disallowed,
      restart: () => {
        core.league = port();
      },
      jobs: () =>
        sql
          .exec<{ id: string; state: string; kind: string }>(
            "SELECT id, state, kind FROM league_jobs WHERE kind = 'rules-file' ORDER BY id",
          )
          .toArray(),
      answer: (one, body, ms, status = 200) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            one.jobId,
            {
              key: one.key,
              status,
              body,
              fetchedAt: ms,
              fromCache: false,
            } satisfies FeedResponse,
            s(ms),
          ),
        ),
    });
  });
}

function publish(sql: SqlStorage, sha = hashOf(PUBLISHED), url = FILE) {
  sql.exec(
    `INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, page_offset, state, created_by, created_at, published_by, published_at)
     VALUES ('set1', 'league', 'khl', '9941', 'League rules', 'rev 1', ?, ?, 0, 'published', 'm', 1, 'm', 1)`,
    url,
    sha,
  );
}
const filePage = (sent: Sent[]) =>
  sent.filter((one) => one.page === "rules-file");

describe("the league's rules file", () => {
  it("is read once a week, from the address the published rules came from", async () => {
    await inServer(async (ctx) => {
      publish(ctx.sql);
      await runLeagueJobs(ctx.core, NOW);
      expect(filePage(ctx.sent)).toHaveLength(1);
      expect(ctx.jobs()).toHaveLength(1);
      expect(ctx.jobs()[0]?.id).toMatch(/:w2029-12-31$/);
      // Planning again the same week adds nothing, even after a restart.
      ctx.restart();
      await runLeagueJobs(ctx.core, NOW + 30_000);
      expect(ctx.jobs()).toHaveLength(1);
      const [job] = ctx.jobs();
      ctx.answer(filePage(ctx.sent)[0] as Sent, PUBLISHED, NOW + 60_000, 304);
      expect(ctx.jobs()[0]?.state).toBe("done");
      // The next week plans one more.
      await runLeagueJobs(ctx.core, NOW + WEEK);
      expect(ctx.jobs()).toHaveLength(2);
      expect(ctx.jobs().map((one) => one.id)).toContain(job?.id);
    });
  });

  it("plans nothing without published rules, or when its page is barred", async () => {
    await inServer(async (ctx) => {
      await runLeagueJobs(ctx.core, NOW);
      expect(ctx.jobs()).toHaveLength(0);
    });
    await inServer(async (ctx) => {
      publish(ctx.sql);
      ctx.disallowed.push("rules-file");
      await runLeagueJobs(ctx.core, NOW);
      expect(filePage(ctx.sent)).toHaveLength(0);
      expect(ctx.jobs()).toHaveLength(0);
    });
  });

  it("remembers a changed file once, even when the answer is delivered twice", async () => {
    await inServer(async (ctx) => {
      publish(ctx.sql);
      await runLeagueJobs(ctx.core, NOW);
      const sent = filePage(ctx.sent)[0] as Sent;
      const changed = "%PDF-1.7 revised rules";
      ctx.answer(sent, changed, NOW + 1000);
      ctx.answer(sent, changed, NOW + 2000);
      expect(ctx.core.storage.kv.get(fileChangedKey("set1"))).toBe(
        hashOf(changed),
      );
      const log = ctx.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM league_sync_log WHERE kind = 'rules-file'",
        )
        .one().n;
      expect(log).toBe(1);
      const view = rulesView(
        ctx.sql,
        { administrator: true, manager: true },
        {},
        ctx.core.storage.kv,
      );
      expect(view.fileChanged).toBe(true);
      expect(
        rulesView(
          ctx.sql,
          { administrator: false, manager: true },
          {},
          ctx.core.storage.kv,
        ).fileChanged,
      ).toBe(false);
    });
  });

  it("forgets a change when the file matches the published rules again", async () => {
    await inServer(async (ctx) => {
      publish(ctx.sql);
      ctx.core.storage.kv.put(fileChangedKey("set1"), "old");
      await runLeagueJobs(ctx.core, NOW);
      ctx.answer(filePage(ctx.sent)[0] as Sent, PUBLISHED, NOW + 1000);
      expect(ctx.core.storage.kv.get(fileChangedKey("set1"))).toBeUndefined();
    });
  });
});
