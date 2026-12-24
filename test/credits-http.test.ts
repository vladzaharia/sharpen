import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { setModule } from "../src/core/module-registry";
import { type CreditStatement, MAX_GRANT } from "../src/credits/catalog";
import { giveCredits } from "../src/credits/grants";
import type { PlatformCredits } from "../src/credits/report";
import type { Env } from "../src/env";
import { teamModule } from "../src/team/module";
import { guildId, namespace, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const origin = "https://sharpen.example";
const member = "100000000000000021";
const captain = "100000000000000022";
const alternate = "100000000000000023";
const admin = "100000000000000024";
const peer = "100000000000000025";
const operator = "100000000000000900";
const api = `${origin}/api/platform/servers/${guildId}/credits`;
const grant = {
  teamId: "t",
  userId,
  amount: 11,
  requestId: "50000000-0000-4000-8000-000000000000",
};
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await namespace().getByName("member-directory").reportSummary(guildId, {});
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      captainRoleId: captain,
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES('t','Blue'),('u','White')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t',?,'staff',0)",
      member,
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO people(id,name) VALUES('p','Skater'),('q','Teammate')",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?1,'p',?3),(?2,'q',?3)",
      userId,
      peer,
      JSON.stringify([member]),
    );
  });
});

it("rechecks the live team seat and never accepts another payer from either app", async () => {
  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/guilds/${guildId}/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith(`/guilds/${guildId}/roles`))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
        { id: admin, name: "Admin", permissions: "8" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected request");
  });
  await runInDurableObject(workshop(), (_, state) => {
    const now = Math.floor(Date.now() / 1000);
    for (const [id, amount] of [
      [userId, 11],
      [peer, 42],
      [null, 53],
    ] as const)
      giveCredits(
        state.storage.sql,
        { ...grant, userId: id, amount, requestId: crypto.randomUUID() },
        operator,
        now,
      );
  });
  const session = await signedIn({ id: userId });
  const get = (app: string, team = "t", query = "") =>
    SELF.fetch(
      `${origin}/api/${app}/credits?guild=${guildId}&team=${team}&userId=${peer}&staff=true${query}`,
      { headers: { Cookie: session.cookie } },
    );
  const read = async (app: string, available: number, amount: number) => {
    const response = await get(app);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const data = await response.json<CreditStatement>();
    expect(data.balance.available).toBe(available);
    expect(data.entries).toHaveLength(1);
    expect(data.entries[0]).toMatchObject({ id: 1, amount });
    expect(data.summary).toEqual({ used: 0, reserved: 0, granted: amount });
    expect(JSON.stringify(data)).not.toMatch(
      /Teammate|Skater|userId|operator|cost|Micros|csrf|reference/,
    );
  };
  await read("player", 41, 11);
  expect((await get("player", "u")).status).toBe(403);
  expect((await get("gameday")).status).toBe(403);
  roles = [member, captain];
  await read("gameday", 353, 53);
  await read("player", 41, 11);
  roles = [member, alternate];
  await read("gameday", 353, 53);
  // Being a C/A on both teams doesn't carry a plan or grants across them.
  const second = "100000000000000026";
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('u',?,'staff',0)",
      second,
    );
  });
  roles = [member, second, alternate];
  for (const app of ["player", "gameday"]) {
    const reply = await get(app, "u");
    expect(reply.status).toBe(200);
    expect(await reply.json<CreditStatement>()).toMatchObject({
      balance: { plan: "none", included: 0, grantBalance: 0, available: 0 },
      entries: [],
    });
  }
  await read("player", 41, 11);
  await read("gameday", 353, 53);
  roles = [admin, member];
  expect((await get("gameday")).status).toBe(403);
  roles = [];
  expect((await get("player")).status).toBe(403);
  expect((await get("player", "t", "&before=0")).status).toBe(400);
  roles = [member, captain];
  await runInDurableObject(workshop(), (_, state) =>
    setModule(state.storage, "team", false, admin, 1),
  );
  for (const app of ["player", "gameday"])
    expect((await get(app)).status).toBe(403);
});

it("serves raw costs and idempotent grants only on the authenticated platform surface", async () => {
  const { cookie, csrf } = await signedIn({ id: operator });
  const get = (suffix = "") =>
    SELF.fetch(api + suffix, { headers: { Cookie: cookie } });
  const post = (value: unknown, token = csrf) =>
    SELF.fetch(api, {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: origin,
        "X-CSRF-Token": token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(value),
    });
  expect(
    (
      await SELF.fetch(`${origin}/platform/servers/${guildId}/credits`, {
        headers: { Cookie: cookie },
      })
    ).status,
  ).toBe(200);
  expect((await get("?team=gone")).status).toBe(404);
  expect((await get("?month=2030-13")).status).toBe(400);
  expect((await post(grant, "old")).status).toBe(403);
  for (const patch of [
    { amount: 0 },
    { amount: 1.5 },
    { amount: -1 },
    { amount: MAX_GRANT + 1 },
    { amount: "5" },
    { operatorId: peer },
    { userId: "" },
    { requestId: "short" },
  ])
    expect((await post({ ...grant, ...patch })).status).toBe(400);
  expect((await post({ ...grant, teamId: "u" })).status).toBe(409);
  expect(await (await post(grant)).json()).toEqual({ status: "granted" });
  expect(await (await post(grant)).json()).toEqual({ status: "duplicate" });
  expect((await post({ ...grant, amount: 3 })).status).toBe(409);
  expect(
    (await post({ ...grant, userId: null, requestId: crypto.randomUUID() }))
      .status,
  ).toBe(200);
  const res = await get("?team=t");
  expect(res.headers.get("Cache-Control")).toContain("no-store");
  const { report, teams } = await res.json<PlatformCredits>();
  expect(teams).toHaveLength(2);
  expect(report?.summary.granted).toBe(22);
  expect(report?.balance.available).toBe(311);
  expect(
    report?.players.find((p) => p.userId === userId)?.balance.available,
  ).toBe(41);
  expect(
    report?.players.find((p) => p.userId === peer)?.balance.available,
  ).toBe(30);
  expect(report?.entries[0]).toMatchObject({
    operatorId: operator,
    userId: null,
    amount: 11,
  });
  expect(report?.costs).toMatchObject({
    total: 0,
    priced: false,
    analysisUnavailable: true,
  });
  expect(report?.costs).not.toHaveProperty("funding");
  await runInDurableObject(workshop(), (server) => {
    const target = server as unknown as { env: Env };
    target.env = {
      ...target.env,
      HONE_PROCESSING: "on",
      HONE_OPENAI_API_KEY: "test-only",
      HONE_VIDEO_POLICY: "",
    };
  });
  const active = await (await get("?team=t")).json<PlatformCredits>();
  expect(active.report?.costs).not.toHaveProperty("analysisUnavailable");
  expect(active.report?.costs).toMatchObject({ total: 0, held: 0, openai: 0 });
  expect(active.report?.balance).toEqual(report?.balance);
  // Module switches leave the platform ledger accessible, but a broken
  // schema must never receive grants or expose a partial report.
  await runInDurableObject(workshop(), (_, state) =>
    setModule(state.storage, "team", false, admin, 1),
  );
  expect((await get("?team=t")).status).toBe(200);
  expect(await (await post(grant)).json()).toEqual({ status: "duplicate" });
  await runInDurableObject(workshop(), (_, state) =>
    state.storage.kv.put("module-broken:team", "test"),
  );
  expect((await get()).status).toBe(404);
  expect((await post(grant)).status).toBe(409);
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.delete("module-broken:team");
  });
  await namespace().getByName("member-directory").platformRemoved(guildId);
  expect((await get()).status).toBe(404);
  expect((await post(grant)).status).toBe(404);
  expect(outbound).not.toHaveBeenCalled();
});

it("lets only a Captain or Alternate switch automatic film from Rally", async () => {
  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/guilds/${guildId}/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith(`/guilds/${guildId}/roles`))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected request");
  });
  const session = await signedIn({ id: userId });
  const url = `${origin}/api/gameday/credits?guild=${guildId}&team=t`;
  const set = (
    filmAuto: unknown,
    csrf = session.csrf,
    team = "t",
    from = origin,
    path = url,
  ) =>
    SELF.fetch(path, {
      method: "POST",
      headers: {
        Cookie: session.cookie,
        Origin: from,
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
      },
      body: JSON.stringify({ team, filmAuto }),
    });
  const read = async () =>
    (
      await SELF.fetch(url, { headers: { Cookie: session.cookie } })
    ).json<CreditStatement>();
  const stored = () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ film_auto: number; film_from: number }>(
          "SELECT film_auto,film_from FROM team_hone WHERE team_id='t'",
        )
        .one(),
    );
  expect((await set(false)).status).toBe(403);
  expect((await stored()).film_auto).toBe(1);
  for (const role of [captain, alternate]) {
    roles = [member, role];
    expect((await set(false, "wrong")).status).toBe(403);
    expect((await set(false)).status).toBe(200);
    expect((await read()).filmAuto).toBe(false);
    const before = Math.floor(Date.now() / 1000);
    expect((await set(true)).status).toBe(200);
    expect((await read()).filmAuto).toBe(true);
    expect((await stored()).film_from).toBeGreaterThanOrEqual(before);
  }
  expect((await set("yes")).status).toBe(400);
  expect((await set("x".repeat(1_000))).status).toBe(400);
  expectLogs("request_failed:input");
  // Another team, another origin and the dashboard's action stay closed.
  expect((await set(false, session.csrf, "u")).status).toBeGreaterThanOrEqual(
    400,
  );
  for (const from of ["https://evil.example", "null"])
    expect((await set(false, session.csrf, "t", from)).status).toBe(403);
  const dashboard = await SELF.fetch(`${origin}/api/team?guild=${guildId}`, {
    method: "POST",
    headers: {
      Cookie: session.cookie,
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": session.csrf,
    },
    body: JSON.stringify({ action: "film-auto", teamId: "t", enabled: false }),
  });
  expect(dashboard.status).toBeGreaterThanOrEqual(400);
  const own = `${origin}/api/player/credits?guild=${guildId}&team=t`;
  expect(
    await (
      await SELF.fetch(own, { headers: { Cookie: session.cookie } })
    ).text(),
  ).not.toContain("filmAuto");
  expect((await stored()).film_auto).toBe(1);
  // With Hone+ off nobody turns it on.
  expect((await set(false)).status).toBe(200);
  await runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec("UPDATE team_hone SET plus_enabled=0"),
  );
  expect((await set(true)).status).not.toBe(200);
  expect((await stored()).film_auto).toBe(0);
});
