import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Env } from "../src/env";
import type { FilmConfirmation, FilmReservation } from "../src/platform-film";
import {
  type BudgetConfig,
  getBudget,
  holdBudget,
  recordBudgetUsage,
} from "../src/team/coaching/budget";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { jobs, lifecycle, reservedWake } from "../src/team/coaching/jobs";
import {
  filmCharges,
  filmStatus,
  reconcileFilm,
} from "../src/team/coaching/reconciliation";
import { teamModule } from "../src/team/module";
import { guildId, namespace, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { registerTeamStub, useTeamModule } from "./team-stub";

const teamId = "private-team";
const jobId = "10000000-0000-4000-8000-000000000001";
const operator = "100000000000000900";
const created = Date.parse("2025-01-31T23:59:00-08:00") / 1000;
const later = created + 3600;
const directory = () => namespace().getByName("member-directory");
const config: BudgetConfig = {
  teamId,
  month: "2025-01",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 10000,
  perDownloadMicros: 2000,
  perFeedHourMicros: 413390,
  perIngestMicros: 4901,
  perAttemptMicros: 75000,
  openaiMicros: 100000000,
  anthropicMicros: 100000000,
  footageMinutes: 600,
  downloads: 20,
  downloadMinutes: 600,
};
const withStorage = <T>(fn: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage));
const ticket = { id: jobId, guildId, teamId };
const aliasId = "10000000-0000-4000-8000-000000000002";
const request = {
  teamId,
  jobId,
  fixtureId: "private-fixture",
  level: "own",
  minutes: 60,
  feeds: 2,
  downloads: 3,
  rankedClips: 7,
} as const;

function seed(storage: DurableObjectStorage) {
  const { sql } = storage;
  return storage.transactionSync(() => {
    sql.exec("INSERT INTO teams(id,name) VALUES(?, 'Private club')", teamId);
    const hold = holdBudget(sql, request, created, config);
    sql.exec(
      `INSERT INTO hone_jobs
      (id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,
       home_ref,away_ref,home_name,away_name,request,quote)
       VALUES (?,?,?,'own','game','private-owner','running',?,?,?,
       'private-home','private-away','Home','Away','{"private":"file"}',?)`,
      jobId,
      teamId,
      request.fixtureId,
      created,
      created,
      created - 86400,
      JSON.stringify(hold),
    );
    holdBudget(sql, { ...request, jobId: aliasId }, created, config);
    recordBudgetUsage(
      sql,
      {
        teamId,
        jobId,
        actual: {
          ...emptyUsage(),
          recordingMicros: 12000,
          downloads: 1,
          downloadMinutes: 30,
        },
      },
      created + 1,
    );
    lifecycle(sql, ticket, env as Env, created + 2, false, {
      action: "failed",
      uncertain: true,
    });
    return { jobId, created, maxMicros: hold.totalMicros };
  });
}

let undo = () => {};
let confirmation: FilmConfirmation;
beforeAll(() => {
  undo = useTeamModule(teamModule);
});
afterAll(() => undo());
beforeEach(async () => {
  confirmation = { ...(await withStorage(seed)), confirmed: true };
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

describe("analysis reconciliation", () => {
  it("closes the exact frozen ceiling after rollover, preserves every meter, and leaves the failed job visible", async () => {
    await withStorage((storage) => {
      const { sql } = storage;
      const before = getBudget(sql, teamId, created);
      const next = getBudget(sql, teamId, later);
      expect(before.heldMicros).toBe(confirmation.maxMicros);
      expect(before.held).toMatchObject({
        downloads: 3,
        downloadMinutes: 90,
        footageMinutes: 120,
      });
      expect(filmStatus(sql, confirmation)).toBe("pending");
      expect(reconcileFilm(storage, confirmation, later)).toEqual({
        status: "closed",
      });
      expect(getBudget(sql, teamId, created)).toMatchObject({
        held: emptyUsage(),
        heldMicros: 0,
        spent: before.held,
        spentMicros: before.heldMicros,
        remaining: before.remaining,
        availableMicros: before.availableMicros,
      });
      expect(getBudget(sql, teamId, later)).toEqual(next);
      expect(jobs(sql, teamId)).toEqual([
        expect.objectContaining({
          id: jobId,
          state: "failed",
          error: expect.stringContaining("full reserved amount"),
          paidMicros: confirmation.maxMicros,
          heldMicros: 0,
          coverage: null,
          clips: 0,
        }),
      ]);
      expect(
        sql
          .exec(
            "SELECT completed,settled_at,json_extract(actual,'$.clips') AS clips FROM hone_budget_jobs",
          )
          .one(),
      ).toEqual({ completed: 0, settled_at: later, clips: 0 });
      expect(sql.exec("SELECT updated,active FROM hone_jobs").one()).toEqual({
        updated: later,
        active: 0,
      });
      expect(filmCharges(sql)).toEqual([]);
      expect(reservedWake(sql)).toEqual([]);
      expect(
        lifecycle(sql, ticket, env as Env, later + 1, true, {
          action: "begin",
        }),
      ).toEqual({ state: "failed" });
      for (const id of [aliasId, jobId])
        expect(holdBudget(sql, { ...request, jobId: id }, later)).toMatchObject(
          {
            jobId,
            duplicate: true,
            state: "settled",
            totalMicros: confirmation.maxMicros,
          },
        );
      expect(filmStatus(sql, confirmation)).toBe("duplicate");
      expect(reconcileFilm(storage, confirmation, later + 20)).toEqual({
        status: "duplicate",
      });
      expect(sql.exec("SELECT updated FROM hone_jobs").one().updated).toBe(
        later,
      );
    });
  });

  it("rolls back the ledger if the failed outcome cannot be written", async () => {
    await withStorage((storage) => {
      const { sql } = storage;
      sql.exec(`CREATE TRIGGER refuse_failure BEFORE UPDATE OF state ON hone_jobs
        BEGIN SELECT RAISE(IGNORE); END;`);
      expect(() => reconcileFilm(storage, confirmation, later)).toThrow();
      expect(filmStatus(sql, confirmation)).toBe("pending");
      expect(getBudget(sql, teamId, created).heldMicros).toBe(
        confirmation.maxMicros,
      );
    });
  });

  it("rechecks the job in the transaction and refuses every live or unrelated outcome", async () => {
    await withStorage((storage) => {
      const { sql } = storage;
      expect(filmStatus(sql, confirmation)).toBe("pending");
      for (const state of [
        "reserved",
        "running",
        "cancelled",
        "failed",
        "complete",
        "withdrawn",
      ]) {
        sql.exec("UPDATE hone_jobs SET state=?", state);
        expect(filmCharges(sql)).toEqual([]);
        expect(reconcileFilm(storage, confirmation, later)).toEqual({
          status: "stale",
        });
      }
      sql.exec("UPDATE hone_jobs SET state='uncertain',active=1");
      expect(reconcileFilm(storage, confirmation, later)).toEqual({
        status: "stale",
      });
      sql.exec("UPDATE hone_jobs SET active=0,quote='{}'");
      expect(filmCharges(sql)).toEqual([]);
      expect(reconcileFilm(storage, confirmation, later)).toEqual({
        status: "stale",
      });
      expect(getBudget(sql, teamId, created).heldMicros).toBe(
        confirmation.maxMicros,
      );
    });
  });
});

const origin = "https://sharpen.example";
const other = "100000000000000070";
const endpoint = (guild = guildId) =>
  `${origin}/api/platform/servers/${guild}/film`;
async function api(id = operator) {
  const { cookie, csrf } = await signedIn({ id });
  const get = (guild?: string) =>
    SELF.fetch(endpoint(guild), { headers: { Cookie: cookie } });
  const post = (
    body: unknown,
    headers: Record<string, string> = {},
    guild?: string,
  ) =>
    SELF.fetch(endpoint(guild), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        Origin: origin,
        Cookie: cookie,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  async function review(guild?: string) {
    const response = await get(guild);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const data = await response.json<{ reservations: FilmReservation[] }>();
    expect(data).toEqual({
      csrf,
      reservations: [
        {
          jobId,
          created,
          version: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        },
      ],
    });
    return { ...data.reservations[0], confirmed: true };
  }
  return { get, post, csrf, review };
}
const audit = async () =>
  (await directory().platformAudit()).filter(
    (r) => r.action === "film-reconcile",
  );

describe("platform analysis review", () => {
  beforeEach(async () => {
    await directory().reportSummary(guildId, {});
  });

  it("lists only reservation references and audits a concurrent confirmation once, even across eviction", async () => {
    const { get, post, csrf, review } = await api();
    await workshop().platformSuspend(true, operator);
    const approval = await review();
    await evictDurableObject(workshop());
    expect(await review()).toEqual(approval);
    const results = await Promise.all([post(approval), post(approval)]);
    expect(await Promise.all(results.map((r) => r.json()))).toEqual(
      expect.arrayContaining([{ status: "closed" }, { status: "duplicate" }]),
    );
    await evictDurableObject(workshop());
    expect(await (await post(approval)).json()).toEqual({
      status: "duplicate",
    });
    expect(await (await get()).json()).toEqual({ csrf, reservations: [] });
    expect(await audit()).toEqual([
      expect.objectContaining({ operatorId: operator, guildId }),
    ]);
    expect(
      await withStorage(
        ({ sql }) => getBudget(sql, teamId, created).spentMicros,
      ),
    ).toBe(confirmation.maxMicros);
    expect((await workshop().platformSummary()).suspended).toBe(true);
    const detail = await runInDurableObject(
      directory(),
      (_, state) =>
        state.storage.sql
          .exec(
            "SELECT detail FROM platform_audit WHERE action='film-reconcile'",
          )
          .one().detail,
    );
    expect(detail).toBe(JSON.stringify([jobId, confirmation.maxMicros]));
    const history = await SELF.fetch(`${origin}/api/platform/audit`, {
      headers: { Cookie: (await signedIn({ id: operator })).cookie },
    });
    expect(history.status).toBe(200);
    expect(await history.text()).not.toMatch(/detail|maxMicros|private-team/);
  });

  it("rejects impersonation, forged writes, missing confirmation, tampered values and attempts to submit usage", async () => {
    const { post, review } = await api();
    const approval = await review();
    const stranger = await api("100000000000000901");
    expect((await stranger.get()).status).toBe(403);
    expect((await stranger.post(approval)).status).toBe(403);
    expect((await post(confirmation)).status).toBe(400);
    const badHeaders: Record<string, string>[] = [
      { Origin: "https://other.example" },
      { "X-CSRF-Token": "invalid" },
      { "Content-Type": "text/plain" },
    ];
    for (const headers of badHeaders)
      expect((await post(approval, headers)).status).toBe(403);
    for (const change of [
      { confirmed: false },
      { confirmed: undefined },
      { confirmed: "true" },
      { version: undefined },
      { version: null },
      { version: "a".repeat(42) },
      { version: "/".repeat(43) },
      { maxMicros: confirmation.maxMicros },
      { maxMicros: 0 },
      { maxMicros: 1.25 },
      { jobId: "wrong" },
      { created: null },
      { actual: emptyUsage() },
      { teamId },
      { operatorId: operator },
      { completed: true },
    ]) {
      const denied = await post({ ...approval, ...change });
      expect(denied.status).toBe(400);
      expect(await denied.json()).toMatchObject({ code: "confirmation" });
    }
    for (const change of [
      { version: "a".repeat(43) },
      { created: created + 1 },
      { jobId: aliasId },
    ]) {
      const refused = await post({ ...approval, ...change });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: "stale" });
    }
    expect(await audit()).toEqual([]);
    expect(await withStorage(({ sql }) => filmStatus(sql, confirmation))).toBe(
      "pending",
    );
  });

  it("requires fresh confirmation if only the original maximum changes", async () => {
    const { post, review } = await api();
    const approval = await review();
    await withStorage(({ sql }) => {
      sql.exec(`UPDATE hone_jobs SET quote=json_set(quote,
        '$.attemptMicros',json_extract(quote,'$.attemptMicros')+1,
        '$.totalMicros',json_extract(quote,'$.totalMicros')+1)`);
      sql.exec(
        "UPDATE hone_budget_jobs SET held=(SELECT quote FROM hone_jobs)",
      );
    });
    const fresh = await review();
    expect(fresh.version).not.toBe(approval.version);
    expect((await post(approval)).status).toBe(409);
    expect(await audit()).toEqual([]);
    expect(await (await post(fresh)).json()).toEqual({ status: "closed" });
    expect(
      await withStorage(
        ({ sql }) => getBudget(sql, teamId, created).spentMicros,
      ),
    ).toBe(confirmation.maxMicros + 1);
  });

  it("never crosses servers or acts on an unlisted or removed server", async () => {
    const { get, post, review } = await api();
    const approval = await review();
    expect((await get(other)).status).toBe(404);
    expect((await post(approval, {}, other)).status).toBe(404);
    await directory().reportSummary(other, {});
    expect(await (await get(other)).json()).toMatchObject({ reservations: [] });
    expect((await post(approval, {}, other)).status).toBe(409);
    // An identical job in another Workshop must still have a different version.
    await runInDurableObject(namespace().getByName(other), (_, state) =>
      seed(state.storage),
    );
    const second = await review(other);
    expect(second.version).not.toBe(approval.version);
    expect((await post(approval, {}, other)).status).toBe(409);
    expect((await post(second)).status).toBe(409);
    await directory().platformRemoved(guildId);
    expect((await get()).status).toBe(404);
    expect((await post(approval)).status).toBe(404);
    expect(await audit()).toEqual([]);
    expect(await withStorage(({ sql }) => filmStatus(sql, confirmation))).toBe(
      "pending",
    );
  });

  it("does not access a failed module’s missing tables", async () => {
    const { get, post, review } = await api();
    const approval = await review();
    await directory().reportSummary(other, {});
    const restore = registerTeamStub();
    try {
      expectLogs("module_migration_failed", "module_enabled_failed");
      expect(await (await get(other)).json()).toMatchObject({
        reservations: [],
      });
      expect((await post(approval, {}, other)).status).toBe(409);
      await runInDurableObject(namespace().getByName(other), (_, state) => {
        expect(state.storage.kv.get("module-broken:team")).toBe(
          "team-0001-broken",
        );
        expect(
          state.storage.sql
            .exec("SELECT name FROM sqlite_master WHERE name='hone_jobs'")
            .toArray(),
        ).toEqual([]);
      });
      expect(await audit()).toEqual([]);
    } finally {
      restore();
    }
  });

  it("keeps unconfirmed recording blocks unavailable for a second download", async () => {
    const coordinator = (env as Env).HONE_COORDINATOR.getByName("installation");
    const blocks = ["a", "b", "c"].map((c) => c.repeat(64));
    const deadline = Date.now() + 60000;
    expect(await coordinator.enter("first", true, deadline)).toBe(true);
    expect(await coordinator.authorize("first", blocks)).toBe(true);
    // Simulate the runner closing with an unknown debit in this isolated fixture.
    await coordinator.release("first", null, true);
    const { post, review } = await api();
    const approval = await review();
    expect(await (await post(approval)).json()).toEqual({ status: "closed" });
    expect(await coordinator.enter("second", true, deadline)).toBe(true);
    for (const block of blocks)
      expect(await coordinator.authorize("second", [block])).toBe(false);
  });

  it("keeps a broken Teams module and a review club isolated from the operator ledger", async () => {
    const { get, post, review } = await api();
    const approval = await review();
    await withStorage((storage) =>
      storage.kv.put("module-broken:team", "test"),
    );
    expect(await (await get()).json()).toMatchObject({ reservations: [] });
    expect((await post(approval)).status).toBe(409);
    expect(await withStorage(({ sql }) => filmStatus(sql, confirmation))).toBe(
      "pending",
    );
    const demo = (env as Env).REVIEW_WORKSHOPS.getByName("offline-demo");
    expect(await demo.platformFilmCharges()).toEqual([]);
    expect(await demo.platformReconcileFilm(confirmation, operator)).toEqual({
      status: "stale",
    });
    expect(await audit()).toEqual([]);
  });
});
