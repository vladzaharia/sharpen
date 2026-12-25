import {
  createExecutionContext,
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import { hashPassword } from "../src/accounts/password";
import { HANDOFF_PATH, loginSession } from "../src/auth";
import type { Env } from "../src/env";
import worker from "../src/index";
import type { Agenda, Snapshot } from "../src/mobile/model";
import { defaults, minutes, refreshOptions } from "../src/mobile/planner";
import type { PlayerHome } from "../src/player/views";
import { reviewServer, sessionWorkshop } from "../src/review/access";
import { REVIEW_USER } from "../src/review/club";
import { fakeMail } from "./fakes/mail";
import { guildId } from "./helpers";
import { outbound } from "./setup";

const auth = "https://auth.sharpen.here";
const stride = "https://stride.sharpen.here";
const rally = "https://rally.sharpen.here";
const SESSION_COOKIE = "__Secure-sharpen.session_token";
const username = "test@example.invalid";
const password = crypto.randomUUID();
const credentials = {
  step: "password",
  username,
  password,
  next: "/apps/player",
};
const bindings = { ...env } as unknown as Env;

async function send(url: string, init: RequestInit = {}, local = bindings) {
  const ctx = createExecutionContext();
  const result = await worker.fetch(new Request(url, init), local, ctx);
  await waitOnExecutionContext(ctx);
  return result;
}

function submit(
  values: Record<string, string> = credentials,
  extra: Record<string, string> = {},
  local = bindings,
) {
  return send(
    `${auth}/signin`,
    {
      method: "POST",
      headers: {
        Origin: auth,
        "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": "203.0.113.7",
        ...extra,
      },
      body: new URLSearchParams(values),
    },
    local,
  );
}

/** A demo account the way the operator script makes one: a demo user with a credential. */
async function demoAccount(name = username, secret = password) {
  const { internalAdapter } = await accountsContext(bindings, auth);
  const user = await internalAdapter.createUser(
    {
      name: "Demo",
      email: name,
      emailVerified: false,
      username: name,
      kind: "demo",
    },
    { method: "admin" },
  );
  await internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await hashPassword(secret),
  });
  return { id: user.id, username: name, password: secret };
}

/** A person with a password forced in directly: the library would never create one. */
async function person(
  discordId: string,
  login: { username: string; password: string },
) {
  const { internalAdapter } = await accountsContext(bindings, auth);
  const user = await internalAdapter.createUser(
    {
      name: "Skater",
      email: `${discordId}@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      username: login.username,
      discordId,
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
  await internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await hashPassword(login.password),
  });
  return user;
}

const count = async (table: string) =>
  (
    await env.ACCOUNTS.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).first<{
      n: number;
    }>()
  )?.n;

const part = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .find((v) => v.startsWith(`${name}=`))
    ?.split(";")[0] ?? "";

const readSessionFrom = (response: Response) =>
  loginSession(
    new Request(`${stride}/api/session`, {
      headers: { Cookie: part(response, SESSION_COOKIE) },
    }),
    bindings,
  );

async function signIn(next = credentials.next) {
  const response = await submit({ ...credentials, next });
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
  const cookie = part(response, SESSION_COOKIE);
  const members = await (
    await send(`${stride}/api/profile-servers`, { headers: { Cookie: cookie } })
  ).json<{ servers: { id: string }[] }>();
  const guild = members.servers[0]?.id;
  if (!guild || !/^9\d{19}$/.test(guild)) throw new Error("Missing demo team");
  const headers = { Cookie: cookie, "X-Sharpen-Guild": guild };
  const session = await loginSession(
    new Request(`${stride}/api/session`, { headers }),
    bindings,
  );
  if (session?.audience !== "review") throw new Error("Missing demo");
  const workshop = sessionWorkshop(bindings, session, guild);
  return {
    guild,
    cookie,
    headers,
    session,
    workshop,
    handoff: () =>
      send(auth + HANDOFF_PATH, {
        headers: {
          ...headers,
          Cookie: `${cookie}; ${part(response, "__Host-sharpen_handoff")}`,
          "Sec-Fetch-Dest": "document",
          Accept: "text/html",
        },
      }),
    get: (path: string, origin = stride) => send(origin + path, { headers }),
    write: (path: string, data: object, origin = stride, csrf = session.csrf) =>
      send(origin + path, {
        method: "POST",
        headers: {
          ...headers,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify(data),
      }),
  };
}

describe("The isolated mobile demo", () => {
  beforeEach(async () => {
    vi.setSystemTime(new Date("2027-03-12T17:30:00-08:00"));
    // The library logs each refused sign-in; refusing is what these tests do.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await demoAccount();
  });
  afterEach(() => expect(outbound).not.toHaveBeenCalled());

  it("a demo account signs in to a private team that ends 12 hours later", async () => {
    vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
    const r = await submit();
    expect(r.status).toBe(303);
    expect(r.headers.get("Location")).toBe(HANDOFF_PATH);
    const s = await readSessionFrom(r);
    expect(s).toMatchObject({ id: REVIEW_USER, audience: "review" });
    expect(s?.expires).toBe(Date.parse("2030-01-02T00:00:00Z"));
    if (!s) throw new Error("Missing demo");
    expect(reviewServer(bindings, s)?.id).toMatch(/^9\d{19}$/);
  });

  it("a person never signs in with a password", async () => {
    await person("100000000000000041", {
      username: "skater@example.com",
      password: "p".repeat(32),
    });
    const response = await submit({
      step: "password",
      username: "skater@example.com",
      password: "p".repeat(32),
      next: "/apps/player",
    });
    expect(response.status).toBe(401);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(await count("session")).toBe(0);
  });

  it("asks for a password only for Stride and Rally, never reflects a password or follows a supplied return URL", async () => {
    fakeMail();
    const ask = async (next: string) =>
      (
        await submit(
          { step: "email", email: username, next },
          {
            "CF-Connecting-IP": "203.0.113.50",
          },
        )
      ).text();
    expect(await ask("/apps/player")).toContain('type="password"');
    expect(await ask("/dashboard")).not.toContain('type="password"');
    for (const next of [
      "/setup",
      "/apps/sharpening",
      "//bad.invalid",
      "/apps/player?frame_id=1",
    ]) {
      expect((await submit({ ...credentials, next })).status).toBe(400);
    }
    for (const headers of [
      { Origin: stride, "Sec-Fetch-Site": "same-origin" },
      { Origin: auth, "Sec-Fetch-Site": "same-site" },
    ]) {
      expect((await submit(credentials, headers)).status).toBe(403);
    }
    const response = await submit({
      ...credentials,
      username: "other@example.invalid",
    });
    expect(response.status).toBe(401);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    const page = await response.text();
    expect(page).not.toContain(password);
    const wrong = await submit({
      ...credentials,
      password: crypto.randomUUID(),
    });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.has("Set-Cookie")).toBe(false);
    expect(
      (await submit({ ...credentials, password: "a".repeat(1800) })).status,
    ).toBe(400);
    expect(await count("session")).toBe(0);
  });

  it("five wrong passwords in five minutes are refused before checking", async () => {
    for (let i = 0; i < 5; i += 1)
      expect(
        (await submit({ ...credentials, password: crypto.randomUUID() }))
          .status,
      ).toBe(401);
    const limited = await submit();
    expect(limited.status).toBe(429);
    expect(limited.headers.has("Set-Cookie")).toBe(false);
    expect(await limited.text()).toContain('data-scene="limited"');
    expect(await count("session")).toBe(0);
    vi.setSystemTime(Date.now() + 301_000);
    expect((await submit()).status).toBe(303);
  });

  it.each([
    ["player", stride],
    ["gameday", rally],
  ])(
    "hands off to %s with only the sample player's identity",
    async (app, origin) => {
      const { get, handoff, guild } = await signIn(
        `/apps/${app}?guild=${guildId}`,
      );
      const response = await handoff();
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("Hollander");
      expect(html).toContain(origin);
      expect(html).not.toContain(guildId);
      expect((await handoff()).status).toBe(302);
      const list = await (await get("/api/apps", origin)).json<{
        apps: { id: string; servers: { guildId: string }[] }[];
      }>();
      expect(list.apps.map((a) => a.id).sort()).toEqual(["gameday", "player"]);
      for (const app of list.apps)
        expect(app.servers.map((s) => s.guildId)).toEqual([guild]);
      expect(await (await get("/api/servers", origin)).json()).toMatchObject({
        servers: [],
      });
      expect(
        await (await get("/api/profile-servers", origin)).json(),
      ).toMatchObject({ servers: [{ id: guild, member: true }] });
      for (const path of [
        "/api/profile",
        "/api/player",
        "/api/player/me",
        "/api/player/sharpening",
        "/api/player/games",
        "/api/gameday/today",
        "/api/tours?surface=player",
      ]) {
        expect((await get(path, origin)).status, path).toBe(200);
      }
    },
  );

  it("isolates game cards, calendar settings and background grants to one sample session", async () => {
    const a = await signIn(),
      b = await signIn();
    for (const [app, origin] of [
      ["player", stride],
      ["gameday", rally],
    ] as const) {
      const path = `/api/${app}/device`;
      const response = await a.get(path, origin);
      expect(response.status).toBe(200);
      const card = await response.json<Agenda>();
      expect(card.guild).toBe(a.guild);
      expect(card.entries.some((row) => row.plan.kind === "game")).toBe(true);
      expect(card.expires).toBeLessThanOrEqual(a.session.expires);
      const different = await (await b.get(path, origin)).json<Agenda>();
      expect(different.scope).not.toBe(card.scope);
      const refresh = (scope: string, format?: "gameday" | "player") =>
        send(origin + path, {
          method: "POST",
          headers: {
            ...a.headers,
            "Content-Type": "application/json",
            "X-Sharpen-Refresh": "1",
          },
          body: JSON.stringify({
            scope,
            refresh: refreshOptions(defaults(app), format),
          }),
        });
      expect((await refresh(different.scope)).status).toBe(403);
      const legacy = await (await refresh(card.scope)).json<Snapshot>();
      expect(legacy.scope).toBe(card.scope);
      const current = await (await refresh(card.scope, app)).json<Snapshot>();
      expect(current.scope).toBe(card.scope);
      if (app === "gameday") {
        for (const snapshot of [legacy, current]) {
          expect(snapshot.plans.some((p) => p.captain)).toBe(true);
          expect(
            snapshot.plans.some(
              (p) => p.leave || p.arrive || p.pack || p.back || p.headHome,
            ),
          ).toBe(false);
          expect(snapshot.refresh).toBe(
            refreshOptions(defaults("gameday"), "gameday"),
          );
        }
      }
      for (const outside of [guildId, b.guild])
        expect(
          (
            await send(origin + path, {
              headers: { ...a.headers, "X-Sharpen-Guild": outside },
            })
          ).status,
        ).toBe(403);
    }
  });

  it("moves Stride's trip with a Rally target and retires the same event on cancellation", async () => {
    const login = await signIn();
    const path = "/api/player/device";
    const { entries, scope } = await (await login.get(path)).json<Agenda>();
    const entry = entries.find(
      (e) => e.plan.kind === "game" && e.plan.confirmed,
    );
    if (!entry?.gameId) throw new Error("Missing confirmed game");
    const { gameId, plan } = entry;
    const options = defaults("player");
    options.protect = true;
    const refresh = async () => {
      const response = await send(stride + path, {
        method: "POST",
        headers: {
          ...login.headers,
          "Content-Type": "application/json",
          "X-Sharpen-Refresh": "1",
        },
        body: JSON.stringify({ scope, refresh: refreshOptions(options) }),
      });
      expect(response.status).toBe(200);
      const { plans } = await response.json<Snapshot>();
      const current = plans.filter((p) => p.id === plan.id);
      if (current.length !== 1 || !current[0])
        throw new Error("Expected exactly one matching game");
      return current[0];
    };
    const initial = await refresh();
    expect(initial.include).toBe(true);
    const update = async (change: object) => {
      const result = await login.write(
        "/api/gameday/action",
        { gameId, ...change },
        rally,
      );
      expect(result.status).toBe(200);
      const saved = await result.json();
      expect(saved).toMatchObject({
        saved: true,
        changed: true,
        current: { gameId },
      });
      return saved;
    };
    const shift = 8;
    const edit = {
      opId: crypto.randomUUID(),
      action: "game-edit",
      dressMinutes: (entry.dressMinutes ?? options.trip.before) + shift,
    };
    const first = await update(edit);
    await evictDurableObject(login.workshop);
    expect(await update(edit)).toEqual(first);
    const earlier = await refresh();
    expect(earlier).toMatchObject({
      start: initial.start,
      end: initial.end,
      back: initial.back,
    });
    for (const step of ["pack", "leave", "arrive", "dress"] as const) {
      const prior = initial[step];
      if (prior === undefined) throw new Error(`Missing ${step}`);
      expect(earlier[step]).toBe(prior - shift * minutes);
    }
    await update({ opId: crypto.randomUUID(), action: "game-cancel" });
    expect(await refresh()).toMatchObject({ cancelled: true, include: false });
  });

  it("refuses live selectors, dashboard access, activities, wrong-origin writes and a disabled account", async () => {
    const { get, write, cookie, headers, session } = await signIn();
    expect((await get(`/api/player?guild=${guildId}`)).status).toBe(403);
    expect(
      (
        await send(`${rally}/api/gameday/today`, {
          headers: { ...headers, "X-Sharpen-Guild": guildId },
        })
      ).status,
    ).toBe(403);
    for (const path of [
      "/api/settings",
      "/api/setup",
      "/api/dashboard",
      "/api/team/players",
      "/api/gameday/bench/league",
    ]) {
      const res = path.endsWith("league")
        ? await write(path, {}, rally)
        : await get(path);
      expect([401, 403], path).toContain(res.status);
    }
    expect((await write("/api/player/action", {}, stride, "no")).status).toBe(
      403,
    );
    expect(
      (
        await send(`${stride}/api/player/action`, {
          method: "POST",
          headers: {
            ...headers,
            Origin: auth,
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrf,
          },
          body: "{}",
        })
      ).status,
    ).toBe(403);
    const token = cookie.slice(SESSION_COOKIE.length + 1);
    const url = `${stride}/api/session`;
    expect(
      (await send(url, { headers: { Authorization: `Bearer ${token}` } }))
        .status,
    ).toBe(401);
    for (const value of [`${token.slice(0, -1)}x`, token.split(".")[0] ?? ""]) {
      expect(
        (await send(url, { headers: { Cookie: `${SESSION_COOKIE}=${value}` } }))
          .status,
      ).toBe(401);
    }
    const stale = await submit(credentials, { Cookie: cookie });
    expect(stale.status).toBe(303);
    expect(stale.headers.get("Location")).toBe(`${auth}/`);
    expect(part(stale, SESSION_COOKIE)).toBe("");
    expect(
      (await send(`${auth}/`, { headers: { Cookie: cookie } })).status,
    ).toBe(200);
    expect((await write("/api/logout", {})).status).toBe(200);
    expect((await get("/api/player")).status).toBe(401);
    const again = await signIn();
    const { internalAdapter } = await accountsContext(bindings, auth);
    await internalAdapter.updateUser(again.session.accountId, {
      disabledAt: new Date(),
    });
    expect((await again.get("/api/session")).status).toBe(401);
    expect((await submit()).status).toBe(401);
  });

  it("blocks and restores a synthetic sender across Stride and Rally inside just this review club", async () => {
    const [a, b] = await Promise.all([signIn(), signIn("/apps/gameday")]);
    const path = "/api/people/blocks";
    const home = (login: typeof a) =>
      login.get("/api/player").then((r) => r.json<PlayerHome>());
    const notice = (await home(a)).hero?.announcements?.[0];
    if (!notice) throw new Error("Missing announcement");
    expect(notice).toMatchObject({ by: "Dolo", canBlock: true });
    const before = await a.get(path, rally);
    expect(before.headers.get("Cache-Control")).toContain("no-store");
    expect(await before.json()).toMatchObject({
      players: [{ name: "Dolo" }],
      blocked: [],
    });
    const choice = {
      action: "block",
      source: "announcement",
      announcementId: notice.id,
      version: notice.version,
      requestId: crypto.randomUUID(),
    };
    expect((await b.get(`${path}?guild=${a.guild}`)).status).toBe(403);
    expect((await a.write(path, choice, stride, "wrong")).status).toBe(403);
    const response = await a.write(path, choice);
    expect(response.status).toBe(200);
    const { blocked } = await response.json<{ blocked: { id: string }[] }>();
    expect(blocked).toMatchObject([{ name: "Dolo" }]);
    expect((await home(a)).hero?.announcements).toEqual([]);
    expect(
      await (await a.get("/api/gameday/today", rally)).text(),
    ).not.toContain(notice.text);
    expect((await home(b)).hero?.announcements).toMatchObject([
      { by: "Dolo", text: notice.text },
    ]);
    expect(
      (
        await a.write(
          path,
          {
            action: "unblock",
            id: blocked[0]?.id,
            requestId: crypto.randomUUID(),
          },
          rally,
        )
      ).status,
    ).toBe(200);
    expect((await home(a)).hero?.announcements).toMatchObject([
      { by: "Dolo", text: notice.text },
    ]);
  });

  it("shares changes between the two roles only within one login, including across restarts", async () => {
    const [a, b] = await Promise.all([signIn(), signIn("/apps/gameday")]);
    expect(a.guild).not.toBe(b.guild);
    expect((await b.get(`/api/player?guild=${a.guild}`)).status).toBe(403);
    expect(
      (await a.get(`/api/gameday/today?guild=${b.guild}`, rally)).status,
    ).toBe(403);
    const read = (login: typeof a) =>
      login.get("/api/player").then((r) => r.json<PlayerHome>());
    const { hero } = await read(a);
    const second = (await read(b)).hero;
    if (!hero || !second) throw new Error("No game");
    const { id, teamId } = hero.game;
    expect(second.game.id).not.toBe(id);
    expect(a.workshop.id.equals(b.workshop.id)).toBe(false);
    const late = {
      action: "running-late",
      gameId: id,
      minutes: 10,
      expectedStartsAt: hero.game.startsAt,
      expectedVersion: hero.game.mine?.version,
      requestId: crypto.randomUUID(),
    };
    const reply = await a.write("/api/player/action", late);
    expect(await reply.json()).toMatchObject({ answer: { timing: "late" } });
    const edit = {
      action: "announcement-edit",
      team: teamId,
      gameId: id,
      requestId: crypto.randomUUID(),
      announcementId: hero.announcements?.[0]?.id,
      expectedVersion: 1,
      text: "Meet at the south doors.",
    };
    const save = () =>
      a.write("/api/gameday/bench/events", edit, rally).then((r) => r.json());
    const [first, retry] = await Promise.all([save(), save()]);
    expect(first).toMatchObject({ current: { version: 2, text: edit.text } });
    expect(retry).toEqual(first);
    const alarm = () =>
      runInDurableObject(a.workshop, (_, ctx) => ctx.storage.getAlarm());
    const expires = await alarm();
    expect(expires).not.toBeNull();
    await evictDurableObject(a.workshop);
    expect((await read(a)).hero?.announcements?.[0]?.text).toBe(edit.text);
    expect((await read(b)).hero?.announcements?.[0]?.text).not.toBe(edit.text);
    expect(await alarm()).toBe(expires);
    expect(await runDurableObjectAlarm(a.workshop)).toBe(true);
    await runInDurableObject(a.workshop, (_, ctx) => {
      expect([...ctx.storage.kv.list()]).toEqual([]);
      expect(
        ctx.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'posts'")
          .toArray(),
      ).toEqual([]);
    });
    expect((await read(b)).hero?.game.id).toBe(second.game.id);
  });
});
