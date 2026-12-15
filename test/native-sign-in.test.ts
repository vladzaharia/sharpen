import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  HANDOFF_PATH,
  handoffDestination,
  loginSession,
  randomToken,
  signIns,
} from "../src/auth";
import type { Env } from "../src/env";
import type { NativeApp } from "../src/native-apps";
import { nativeKey, pkce } from "../src/native-auth";
import { guildId, userId } from "./helpers";
import { outbound } from "./setup";

const origin = "https://auth.sharpen.here";
const auth = (path: string, cookie = "") =>
  SELF.fetch(origin + path, {
    headers: {
      Cookie: cookie,
      "Sec-Fetch-Dest": "document",
      Accept: "text/html",
    },
    redirect: "manual",
  });
const bindings = env as unknown as Env;
const destination = (response: Response) =>
  new URL(response.headers.get("Location") ?? "");
type Fields = Record<string, string>;
async function start(app: NativeApp = "stride") {
  const state = randomToken();
  const code_verifier = randomToken();
  const challenge = await pkce(code_verifier);
  const next = `${app === "stride" ? "/apps/player/games/abc" : "/apps/gameday/team/calendar"}?guild=${guildId}`;
  const params = new URLSearchParams({
    app,
    next,
    state,
    code_challenge: challenge,
  });
  const result = await auth(`/auth/native/start?${params}`);
  const target = destination(result);
  expect(result.status).toBe(302);
  expect(target.origin).toBe("https://discord.com");
  expect(target.searchParams.get("state")).not.toBe(state);
  expect(target.searchParams.get("code_challenge")).not.toBe(challenge);
  expect(target.searchParams.get("code_challenge_method")).toBe("S256");
  expect(target.searchParams.get("redirect_uri")).toBe(
    `${origin}/auth/callback`,
  );
  return { params, app, state, code_verifier, next, challenge, result };
}

const complete = (result: Response, end: string) =>
  auth(
    `/auth/callback?${end}&state=${destination(result).searchParams.get("state")}`,
    result.headers.get("Set-Cookie")?.split(";")[0],
  );

async function approve(app: NativeApp = "stride", prompt = false) {
  const { state, code_verifier, next, challenge, result } = await start(app);
  const grant = prompt
    ? await complete(result, "error=interaction_required")
    : result;
  expect(destination(grant).searchParams.get("prompt")).toBe(
    prompt ? "consent" : "none",
  );
  // Exercise workerd's Request parser before stubbing the network. A plain
  // fetch mock accepts options the deployed runtime may reject synchronously.
  outbound.mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(request.redirect).toBe("error");
    if (request.url.endsWith("/oauth2/token"))
      return Response.json({ access_token: "test-token" });
    if (request.url.endsWith("/users/@me"))
      return Response.json({ id: userId, username: "Test skater" });
    throw new Error("Unexpected request");
  });
  const browser = await complete(grant, "code=discord-authorization");
  expect(browser.status).toBe(302);
  expect(browser.headers.getSetCookie()).toEqual([
    expect.stringMatching(/^__Host-sharpen_login=;.*Max-Age=0/),
  ]);
  expect(browser.headers.get("Referrer-Policy")).toBe("no-referrer");
  const link = destination(browser);
  expect(link.origin + link.pathname).toBe(
    `https://${app}.sharpen.here/native/callback`,
  );
  expect(link.searchParams.size).toBe(2);
  expect(link.searchParams.get("state")).toBe(state);
  const code = link.searchParams.get("code") ?? "";
  expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(link.href).not.toMatch(
    /test-token|discord-authorization|session|guild|verifier/,
  );
  const proof = await nativeKey({ app, state, challenge }, code);
  return { fields: { app, state, code, code_verifier }, next, proof, link };
}

function exchange(
  fields: Fields,
  headers: Fields = {},
  suffix = "",
  host = origin,
) {
  const agent = fields.app === "rally" ? "iOS Rally" : "Android Stride direct";
  return SELF.fetch(`${host}/auth/native/exchange`, {
    redirect: "manual",
    method: "POST",
    body: new URLSearchParams(fields).toString() + suffix,
    headers: {
      "User-Agent": `Mozilla/5.0 SharpenNative/1 ${agent}`,
      Origin: "null",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-Dest": "document",
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
  });
}

describe("sign-in from the installed apps", () => {
  it.each(["stride", "rally"] as const)(
    "returns to %s after Discord and hands the verified player to the ordinary jersey transition",
    async (app) => {
      const { fields, next, link } = await approve(app, app === "rally");
      const fallback = await SELF.fetch(link.href);
      expect(fallback.headers.get("Cache-Control")).toBe("no-store");
      expect(fallback.headers.has("Set-Cookie")).toBe(false);
      expect(await fallback.text()).not.toContain(fields.code);
      const response = await exchange(fields);
      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
      const issued = response.headers.getSetCookie();
      expect(issued).toContainEqual(
        expect.stringMatching(
          /^__Secure-sharpen_session=.*Domain=sharpen\.here;.*Secure; HttpOnly; SameSite=Lax/,
        ),
      );
      const request = new Request(origin + HANDOFF_PATH, {
        headers: { Cookie: issued.map((c) => c.split(";")[0]).join("; ") },
      });
      expect((await loginSession(request, bindings))?.id).toBe(userId);
      expect((await handoffDestination(request, bindings))?.next).toBe(next);
    },
  );

  it("binds the code to one app, navigation, state and verifier without spending it on a failed attempt", async () => {
    const { fields } = await approve();
    for (const change of [
      { app: "rally" },
      { code_verifier: randomToken() },
      { state: randomToken() },
      { code: randomToken() },
      { code: "short" },
    ]) {
      expect((await exchange({ ...fields, ...change })).status).toBe(400);
    }
    for (const extra of [
      { "User-Agent": "Mozilla/5.0" },
      { "User-Agent": "Mozilla/5.0 SharpenNative/1 iOS Rally" },
      { "Sec-Fetch-Dest": "iframe" },
      { "Sec-Fetch-Site": "cross-site" },
      { "Sec-Fetch-Mode": "cors" },
      { Origin: "https://elsewhere.invalid" },
      { Referer: origin },
      { "Content-Type": "text/plain" },
    ] as Fields[])
      expect((await exchange(fields, extra)).status).toBe(400);
    expect((await exchange(fields, {}, "&app=stride")).status).toBe(400);
    expect((await exchange(fields, {}, "a".repeat(513))).status).toBe(400);
    expect(
      (await exchange(fields, {}, "", "https://stride.sharpen.here")).status,
    ).toBe(404);
    expect(
      (
        await exchange(fields, {
          "User-Agent": "Mozilla/5.0 SharpenNative/1 Android Stride fdroid",
        })
      ).status,
    ).toBe(303);
  });

  it("isolates approvals from servers and other session directories", async () => {
    const key = "cd".repeat(32);
    const right = signIns(bindings, key);
    await right.saveNativeApproval(key, "original");
    for (const other of [
      bindings.WORKSHOPS.getByName(guildId),
      signIns(bindings, "ab".repeat(32)),
    ]) {
      await runInDurableObject(other, (instance, state) => {
        const signInTables = () =>
          state.storage.sql
            .exec("SELECT name FROM sqlite_master WHERE name='sign_ins'")
            .toArray();
        const before = signInTables();
        expect(() => instance.saveNativeApproval(key, "replacement")).toThrow(
          "Unknown action",
        );
        expect(() => instance.takeNativeApproval(key)).toThrow(
          "Unknown action",
        );
        expect(signInTables()).toEqual(before);
      });
    }
    await runInDurableObject(right, (instance) => {
      expect(() => instance.saveNativeApproval("cd", "malformed")).toThrow(
        "Unknown action",
      );
    });
    await expect(right.takeNativeApproval(key)).resolves.toBe("original");
    await expect(right.takeNativeApproval(key)).resolves.toBeFalsy();
  });

  it("redeems a sealed approval once across concurrent exchanges and restarts", async () => {
    const { fields, proof } = await approve("rally");
    const directory = signIns(bindings, proof.row);
    await runInDurableObject(directory, (_, store) => {
      const row = store.storage.sql
        .exec<{ value: string }>(
          "SELECT value FROM sign_ins WHERE key=?",
          `native:${proof.row}`,
        )
        .one();
      expect(row.value).not.toMatch(/Test skater|apps\/gameday|username/);
    });
    await evictDurableObject(directory);
    const pair = await Promise.all([exchange(fields), exchange(fields)]);
    expect(pair.map((r) => r.status).sort()).toEqual([303, 400]);
    expect(pair.filter((r) => r.headers.has("Set-Cookie"))).toHaveLength(1);
    await evictDurableObject(signIns(bindings, proof.row));
    expect((await exchange(fields)).status).toBe(400);
  });

  it("will not issue a session for a late callback", async () => {
    const { fields, proof } = await approve();
    await runInDurableObject(signIns(bindings, proof.row), (_, store) => {
      store.storage.sql.exec(
        "UPDATE sign_ins SET expires_at=0 WHERE key=?",
        `native:${proof.row}`,
      );
    });
    const response = await exchange(fields);
    expect(response.status).toBe(400);
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  it("rejects other hosts, duplicate inputs, competing apps, unsafe return paths and PKCE downgrades", async () => {
    const { params } = await start();
    for (const next of [
      "https://example.net",
      "//outside.invalid",
      "/dashboard",
      "/apps/gameday",
      "/apps/player/../player",
      "/apps/player?legacyInstall=1",
      "/apps/player?frame_id=1",
      "/profile?id=12",
    ]) {
      const bad = new URLSearchParams(params);
      bad.set("next", next);
      expect((await auth(`/auth/native/start?${bad}`)).status).toBe(400);
    }
    for (const suffix of [
      "&app=stride",
      "&state=invalid",
      "&code_challenge_method=plain",
    ])
      expect((await auth(`/auth/native/start?${params}${suffix}`)).status).toBe(
        400,
      );
    params.set("app", "unsupported");
    expect((await auth(`/auth/native/start?${params}`)).status).toBe(400);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("does not exchange ambiguous, prefetched or embedded Discord responses", async () => {
    const { result } = await start();
    const login = result.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    const state = destination(result).searchParams.get("state");
    const url = `${origin}/auth/callback?state=${state}&code=ok`;
    for (const tail of [
      `&state=${state}`,
      "&code=other",
      "&error=access_denied",
    ]) {
      const response = await SELF.fetch(url + tail, {
        headers: { Cookie: login },
        redirect: "manual",
      });
      expect(response.status).toBe(400);
    }
    for (const headers of [
      { Cookie: `${login}; ${login}` },
      { Cookie: login, "Sec-Fetch-Dest": "iframe" },
      { Cookie: login, "Sec-Purpose": "prefetch" },
      { Cookie: login, Purpose: "prefetch" },
    ] as Fields[]) {
      const response = await SELF.fetch(url, { headers, redirect: "manual" });
      expect(response.status).toBe(400);
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it.each(["token", "identity"])(
    "rejects a redirect at the Discord %s endpoint",
    async (step) => {
      const { result, state } = await start();
      outbound.mockImplementation(async (input) => {
        if (step === "identity" && String(input).endsWith("/oauth2/token"))
          return Response.json({ access_token: "test-token" });
        throw new TypeError("Redirect refused");
      });
      const callback = destination(
        await complete(result, "code=discord-authorization"),
      );
      expect(callback.searchParams.get("error")).toBe("failed");
      expect(callback.searchParams.get("state")).toBe(state);
      expect(callback.searchParams.has("code")).toBe(false);
      expect(outbound).toHaveBeenCalledTimes(step === "identity" ? 2 : 1);
      for (const [input, init] of outbound.mock.calls) {
        expect(new Request(input, init).redirect).toBe("error");
      }
    },
  );

  it("requires a valid Discord token before contacting the identity endpoint", async () => {
    const { result } = await start();
    outbound.mockResolvedValueOnce(Response.json({ access_token: null }));
    const callback = await complete(result, "code=invalid-token");
    expect(destination(callback).searchParams.get("error")).toBe("failed");
    expect(outbound).toHaveBeenCalledTimes(1);
  });

  it("returns cancellations and failed exchanges only to the authenticated request's product", async () => {
    for (const success of [false, true]) {
      const { result, state } = await start("rally");
      outbound.mockResolvedValueOnce(new Response(null, { status: 400 }));
      const response = await complete(
        result,
        success ? "code=invalid" : "error=access_denied",
      );
      const url = destination(response);
      expect(url.origin).toBe("https://rally.sharpen.here");
      expect(url.searchParams.get("state")).toBe(state);
      expect(url.searchParams.get("error")).toBe(
        success ? "failed" : "cancelled",
      );
      expect(url.searchParams.has("code")).toBe(false);
      expect(response.headers.get("Set-Cookie")).not.toContain(
        "sharpen_session",
      );
    }
  });
});
