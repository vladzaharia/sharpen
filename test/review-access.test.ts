import {
  createExecutionContext,
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HANDOFF_PATH,
  loginSession,
  SESSION_COOKIE,
  signCookie,
} from "../src/auth";
import { hex } from "../src/bytes";
import type { Env } from "../src/env";
import worker from "../src/index";
import type { Agenda, Snapshot } from "../src/mobile/model";
import { defaults, minutes, refreshOptions } from "../src/mobile/planner";
import type { PlayerHome } from "../src/player/views";
import { REVIEW_PREFIX, sessionWorkshop } from "../src/review/access";
import { REVIEW_USER } from "../src/review/club";
import { guildId } from "./helpers";
import { outbound } from "./setup";

const auth = "https://auth.sharpen.here";
const stride = "https://stride.sharpen.here";
const rally = "https://rally.sharpen.here";
const username = "test@example.invalid";
const password = crypto.randomUUID();
const credentials = { username, password, next: "/apps/player" };
const bindings = { ...env } as unknown as Env;

async function send(url: string, init: RequestInit = {}, local = bindings) {
  const ctx = createExecutionContext();
  const result = await worker.fetch(new Request(url, init), local, ctx);
  await waitOnExecutionContext(ctx);
  return result;
}

function submit(
  values = credentials,
  extra: Record<string, string> = {},
  local = bindings,
) {
  return send(
    `${auth}/signin`,
    {
      method: "POST",
      headers: { Origin: auth, "Sec-Fetch-Site": "same-origin", ...extra },
      body: new URLSearchParams(values),
    },
    local,
  );
}

async function signIn(next = credentials.next) {
  const response = await submit({ ...credentials, next });
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
  const issued = response.headers.getSetCookie();
  const part = (name: string) =>
    issued.find((v) => v.startsWith(`${name}=`))?.split(";")[0] ?? "";
  const cookie = part(SESSION_COOKIE);
  expect(cookie).toContain(`=${REVIEW_PREFIX}`);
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
          Cookie: `${cookie}; ${part("__Host-sharpen_handoff")}`,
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
    bindings.APP_REVIEW_DIGEST = hex(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(`${username}\0${password}`),
        ),
      ),
    );
  });
  afterEach(() => expect(outbound).not.toHaveBeenCalled());

  it("is opt-in and never reflects credentials or follows a supplied return URL", async () => {
    const disabled = { ...bindings, APP_REVIEW_DIGEST: "" };
    const entry = `${auth}/?next=/apps/player`;
    expect(await (await send(entry, {}, disabled)).text()).not.toContain(
      "Demo account",
    );
    expect(await (await send(entry)).text()).toContain("Demo account");
    expect(await (await send(`${auth}/?next=/dashboard`)).text()).not.toContain(
      "Demo account",
    );
    expect((await submit(credentials, {}, disabled)).status).toBe(400);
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
    expect(page).not.toContain("other@example.invalid");
    expect(
      (await submit({ ...credentials, password: crypto.randomUUID() })).status,
    ).toBe(401);
    expect(
      (await submit({ ...credentials, password: "a".repeat(1800) })).status,
    ).toBe(400);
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
      expect(html).toContain("Kim");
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
      const refresh = (scope: string) =>
        send(origin + path, {
          method: "POST",
          headers: {
            ...a.headers,
            "Content-Type": "application/json",
            "X-Sharpen-Refresh": "1",
          },
          body: JSON.stringify({
            scope,
            refresh: refreshOptions(defaults(app)),
          }),
        });
      expect((await refresh(different.scope)).status).toBe(403);
      expect((await (await refresh(card.scope)).json<Snapshot>()).scope).toBe(
        card.scope,
      );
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

  it("refuses live selectors, dashboard access, activities, wrong-origin writes and invalidated credentials", async () => {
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
    for (const value of [
      token.slice(REVIEW_PREFIX.length),
      await signCookie(
        { ...session, id: REVIEW_USER },
        bindings.SESSION_SECRET,
      ),
    ]) {
      expect(
        (await send(url, { headers: { Cookie: `${SESSION_COOKIE}=${value}` } }))
          .status,
      ).toBe(401);
    }
    const stale = await submit(credentials, { Cookie: cookie });
    expect(stale.status).toBe(303);
    expect(stale.headers.get("Location")).toBe(`${auth}/`);
    expect(stale.headers.has("Set-Cookie")).toBe(false);
    expect(
      (await send(`${auth}/`, { headers: { Cookie: cookie } })).status,
    ).toBe(200);
    for (const digest of ["", "0".repeat(64), "disabled"]) {
      expect(
        (
          await send(
            url,
            { headers },
            { ...bindings, APP_REVIEW_DIGEST: digest },
          )
        ).status,
      ).toBe(401);
    }
    expect((await write("/api/logout", {})).status).toBe(200);
    expect((await get("/api/player")).status).toBe(401);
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
