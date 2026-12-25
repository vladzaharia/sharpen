import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { forServer, webUrl } from "../src/discord-layout";
import type { Env } from "../src/env";
import { brandKey, signedServer } from "../src/index";
import {
  linkSignature,
  signServer,
  validServerSignature,
} from "../src/server-link";
import {
  BRAND_CACHE_SECONDS,
  BRAND_WAIT_MS,
  cleanServerName,
} from "../src/server-name";
import { signInJersey } from "../src/sign-in-jersey";
import { signInPage } from "../src/web-routes";
import { Workshop } from "../src/workshop";
import { namespace } from "./helpers";
import { outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const guild = "100000000000000555";
const gone = "100000000000000556";
const icon = "b".repeat(32);
const sig = signServer(secret, guild);
const page = async (id = guild, proof = sig) => {
  const response = await SELF.fetch(
    `https://sharpen.example/signin?guild=${id}&sig=${proof}`,
  );
  return { status: response.status, html: await response.text() };
};
const brand = (name: unknown, picture: unknown = null) =>
  namespace().getByName(guild).bootstrap(guild, { name, icon: picture });
const shown = (html: string) =>
  html.match(/<div class="entry-server">.*?<\/div>/)?.[0];

describe("a signed server's sign-in jersey", () => {
  it("uses the next game for opted-in teams and never caches the schedule or the colors", async () => {
    await brand("Owls");
    const team = "private-team-id";
    const kit = {
      home: { primary: "#143465", secondary: "#ef9920" },
      away: { primary: "#f7f7ef", secondary: "#1281de" },
    };
    const next = JSON.stringify({ jerseyColors: kit, loginJersey: "next" });
    const workshop = namespace().getByName(guild);
    await runInDurableObject(workshop, (_, state) => {
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO teams (id,name,jerseys) VALUES (?, 'Private name', ?)",
        team,
        next,
      );
      const now = Math.floor(Date.now() / 1000);
      for (const [id, kind, status, home, delta] of [
        ["past", "game", "scheduled", 0, -7200],
        ["rink", "practice", "scheduled", 0, 1000],
        ["postponed", "game", "postponed", 0, 2000],
        ["next", "playoff", "scheduled", 1, 3000],
        ["future", "game", "scheduled", 0, 9000],
      ] as const)
        sql.exec(
          `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,kind,status,home,created_at,updated_at)
         VALUES (?,?,?,?,'America/Los_Angeles','2030-01-01','12:00','Private opponent','manual',?,?,?,0,0)`,
          id,
          team,
          now + delta,
          now + delta + 3600,
          kind,
          status,
          home,
        );
      expect(signInJersey(sql, now, [])).toBeUndefined();
      expect(signInJersey(sql, now, ["another"])).toBeUndefined();
      expect(signInJersey(sql, now, [team])).toEqual({
        jerseyColors: kit,
        expectedSide: "home",
      });
      expect(signInJersey(sql, now + 3500, [team])?.expectedSide).toBe("away");
      expect(signInJersey(sql, now + 9500, [team])).toEqual({
        jerseyColors: kit,
      });
    });
    expect((await page(guild, "wrong")).html).not.toContain(kit.home.primary);
    const response = await SELF.fetch(
      `https://sharpen.example/signin?guild=${guild}&sig=${sig}`,
    );
    const html = await response.text();
    const nonce = html.match(/<style nonce="([^"]+)">/)?.[1];
    expect(nonce).toBeTruthy();
    expect(response.headers.get("content-security-policy")).toContain(
      `'nonce-${nonce}'`,
    );
    expect(html).toContain(`--cloth:${kit.home.primary}`);
    expect(html).toContain(kit.home.secondary);
    expect(html).not.toMatch(
      /private-team-id|Private name|Private opponent|2030-01-01/,
    );
    expect(await caches.default.match(brandKey(guild))).toBeUndefined();
    await runInDurableObject(workshop, (_, state) => {
      state.storage.sql.exec(
        "UPDATE games SET status='cancelled' WHERE id='next'",
      );
    });
    expect((await page()).html).toContain(`--cloth:${kit.away.primary}`);
    await runInDurableObject(workshop, (_, state) => {
      state.storage.sql.exec(
        "UPDATE teams SET jerseys=?",
        JSON.stringify({ jerseyColors: kit, loginJersey: "app" }),
      );
    });
    expect((await page()).html).not.toContain(kit.away.primary);
  });
});

describe("the name that may be shown", () => {
  it("strips control, zero-width and bidirectional characters and collapses whitespace", () => {
    expect(cleanServerName("  Harbor ‮Skate​\u0007   Club\n")).toBe(
      "Harbor Skate Club",
    );
    expect(cleanServerName("⁦Rink⁩  Rats﻿")).toBe("Rink Rats");
  });
  it("shows nothing for a link, an address or an invite", () => {
    for (const name of [
      "https://evil.example",
      "http://x",
      "ftp://x",
      "javascript:alert(1)",
      "www.evil",
      "sharpen.here",
      "evil.example.com",
      "Free gear at evil.gg",
      "ev​il.com",
      "evil . com",
      "evil。com",
      "support@evil.example",
      "discord.gg/abcdefg",
      "gg/abcdefg",
      "dsc.gg/x",
      "Join /invite now",
    ])
      expect(cleanServerName(name), name).toBeNull();
  });
  it("turns every dot, look-alike dot and separator into a space, so no name reads as a link", () => {
    const shownAs: Record<string, string> = {
      "evil.lol": "evil lol",
      "evil.pw": "evil pw",
      "1.2.3.4": "1 2 3 4",
      "evil.\u0441om": "evil сom",
      "evil\u00b7com": "evil com",
      "evil\u2027com": "evil com",
      "evil\ua4f8com": "evil com",
      "evil\u06d4com": "evil com",
      "evil[.]com": "evil com",
      "evil/com": "evil com",
      "evil\\com": "evil com",
      "evil:com": "evil com",
      evil_com: "evil com",
      "evil|com": "evil com",
      "St. Louis Blades": "St Louis Blades",
      "Hockey 2.0 crew": "Hockey 2 0 crew",
      "Rink\u2019s (A) #1 + B-team, go!": "Rink\u2019s (A) #1 + B-team, go!",
      "example dot com": "example dot com",
    };
    for (const [name, expected] of Object.entries(shownAs))
      expect(cleanServerName(name), name).toBe(expected);
    expect(cleanServerName("evil.com")).toBeNull();
  });
  it("hides a full-width link only because the name is normalised first", () => {
    expect(cleanServerName("ｗｗｗ．evil")).toBeNull();
    expect(cleanServerName("ｅｖｉｌ．ｃｏｍ")).toBeNull();
  });
  it("shows nothing for a name of only symbols or punctuation", () => {
    for (const name of ["😀😀", "★ ☆", "...", "- & ! ()", "_|/\\", "‍"])
      expect(cleanServerName(name), name).toBeNull();
  });
  it("keeps names in other scripts", () => {
    for (const name of [
      "Хоккейный клуб",
      "ホッケークラブ",
      "نادي الهوكي",
      "Café Zoë",
      "क्लब",
    ])
      expect(cleanServerName(name), name).toBe(name);
  });
  it("cuts on a whole character: no split pair, no dangling mark, and cleaning twice changes nothing", () => {
    const name = `${"a".repeat(36)}😀x\u0301x\u0301${"b".repeat(20)}`;
    const cut = cleanServerName(name) ?? "";
    expect(cut).toBe(`${"a".repeat(36)} x\u0301…`);
    expect(encodeURIComponent(cut)).toBe(encodeURIComponent(cut));
    expect([...cut].length).toBeLessThanOrEqual(40);
    expect(cleanServerName(cut)).toBe(cut);
    const marked = `${"a".repeat(38)}x\u0301${"b".repeat(20)}`;
    expect(cleanServerName(marked)).toBe(`${"a".repeat(38)}…`);
    // A cut can never leave a name that ends like a link.
    const tail = cleanServerName(`${"a".repeat(32)} evil.com${"y".repeat(20)}`);
    expect(tail).toBe(`${"a".repeat(32)} evil c…`);
    expect(tail).not.toContain(".");
  });
  it("shows nothing for a blank or non-string name", () => {
    for (const name of ["", "   ", "​‮", 5, null, undefined, {}])
      expect(cleanServerName(name)).toBeNull();
  });
  it("keeps ordinary names, and cuts a long one to 40 characters with an ellipsis", () => {
    for (const name of ["Harbor Skate Club", "Rinks & Rats", "Hockey 2 crew"])
      expect(cleanServerName(name)).toBe(name);
    const cut = cleanServerName("a".repeat(100)) ?? "";
    expect([...cut]).toHaveLength(40);
    expect(cut.endsWith("…")).toBe(true);
    expect(cleanServerName("a".repeat(40))).toBe("a".repeat(40));
    expect(cleanServerName("😀".repeat(60))).toBeNull();
    expect(cleanServerName(cut)).toBe(cut);
  });
});

describe("the name as stored and as rendered", () => {
  it("stores the reduced name, and clears the old one for a name that may not be shown", async () => {
    await brand("Harbor ‮Club");
    expect(await namespace().getByName(guild).serverBrand()).toEqual({
      name: "Harbor Club",
      icon: null,
    });
    await brand("evil.example");
    expect(await namespace().getByName(guild).serverBrand()).toBeNull();
  });
  it("cleans the name as it is stored, on the stored value itself", async () => {
    await brand("St. Louis \u202eBlades", icon);
    const stored = await runInDurableObject(
      namespace().getByName(guild),
      (_, state) => state.storage.kv.get("server-brand"),
    );
    expect(stored).toEqual({ name: "St Louis Blades", icon });
    await brand("evil.com");
    const gone = await runInDurableObject(
      namespace().getByName(guild),
      (_, state) => state.storage.kv.get("server-brand"),
    );
    expect(gone).toBeUndefined();
  });
  it("keeps the brand when a server is bootstrapped without one", async () => {
    await brand("Harbor Club", icon);
    await namespace().getByName(guild).bootstrap(guild);
    expect(await namespace().getByName(guild).serverBrand()).toEqual({
      name: "Harbor Club",
      icon: `/guild-icons/${guild}/${icon}.png`,
    });
  });
  it("drops an icon hash that is not one", async () => {
    await brand("Harbor Club", "../../x");
    expect((await namespace().getByName(guild).serverBrand())?.icon).toBeNull();
  });
  it("reduces again where it renders", async () => {
    await runInDurableObject(namespace().getByName(guild), (_, state) => {
      state.storage.kv.put("guild-id", guild);
      state.storage.kv.put("server-brand", {
        name: "evil.example",
        icon: null,
      });
    });
    expect(await namespace().getByName(guild).serverBrand()).toBeNull();
    const html = await signInPage("/profile", {
      name: "‮https://evil.example",
      icon: null,
    }).text();
    expect(html).not.toContain("entry-server");
    const long = await signInPage("/profile", {
      name: "x".repeat(100),
      icon: "https://evil.example/a.png",
    }).text();
    expect(shown(long)).toBe(
      `<div class="entry-server"><b class="entry-crest" aria-hidden="true">X</b><span>${"x".repeat(39)}…</span></div>`,
    );
    expect(long).not.toContain("evil.example");
    expect(long).not.toContain("title=");
  });
  it("shows the name at 40 characters on a page, beside the icon", async () => {
    await brand("y".repeat(100), icon);
    const { html } = await page();
    expect(shown(html)).toBe(
      `<div class="entry-server"><img src="/guild-icons/${guild}/${icon}.png" width="20" height="20" alt=""><span>${"y".repeat(39)}…</span></div>`,
    );
    expect(html).not.toMatch(/<h[1-6][^>]*>[^<]*y{5}/);
  });
});

describe("the lookup on the sign-in page", () => {
  const stub = (serverBrand: () => unknown) =>
    vi
      .spyOn(env.WORKSHOPS, "getByName")
      .mockReturnValue({ serverBrand } as never);

  it("is the plain page with status 200 when the lookup throws", async () => {
    stub(() => Promise.reject(new Error("down")));
    const { status, html } = await page();
    expect(status).toBe(200);
    expect(html).not.toContain("entry-server");
    expect(html).toContain('<h1 class="auth-big"><span>Sign in</span></h1>');
  });
  it("is the plain page with status 200 when the lookup is slower than the bound", async () => {
    stub(() => new Promise(() => undefined));
    const pending = signedServer(
      env as unknown as Env,
      `/profile?guild=${guild}&sig=${sig}`,
    );
    await vi.advanceTimersByTimeAsync(BRAND_WAIT_MS + 1);
    expect(await pending).toBeUndefined();
    // Nothing the lookup did not answer is kept.
    expect(await caches.default.match(brandKey(guild))).toBeUndefined();
  });
  it("shows the server for a lookup just under the bound and the plain page just over it", async () => {
    const answerAfter = (ms: number) =>
      stub(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ name: "Harbor Club", icon: null }), ms),
          ),
      );
    const lookup = () =>
      signedServer(env as unknown as Env, `/profile?guild=${guild}&sig=${sig}`);
    answerAfter(BRAND_WAIT_MS - 1);
    const fast = lookup();
    await vi.advanceTimersByTimeAsync(BRAND_WAIT_MS);
    expect(await fast).toEqual({ name: "Harbor Club", icon: null });
    await caches.default.delete(brandKey(guild));
    answerAfter(BRAND_WAIT_MS + 1);
    const slow = lookup();
    await vi.advanceTimersByTimeAsync(BRAND_WAIT_MS + 2);
    expect(await slow).toBeUndefined();
  });
  it("reaches the server once for repeated hits on one valid link, with a key that has no signature", async () => {
    await brand("Harbor Club", icon);
    const spy = vi.spyOn(env.WORKSHOPS, "getByName");
    for (let i = 0; i < 3; i++)
      expect(shown((await page()).html)).toContain("Harbor Club");
    expect(spy).toHaveBeenCalledTimes(1);
    const cached = await caches.default.match(brandKey(guild));
    expect(cached?.headers.get("Cache-Control")).toBe(
      `max-age=${BRAND_CACHE_SECONDS}`,
    );
    expect(brandKey(guild).url).not.toContain(sig);
    expect(BRAND_CACHE_SECONDS).toBeLessThanOrEqual(300);
  });
  it("neither reads nor writes the cache before the signature verifies", async () => {
    await brand("Harbor Club");
    await page();
    const match = vi.spyOn(caches.default, "match");
    const put = vi.spyOn(caches.default, "put");
    for (const proof of ["A".repeat(22), "short", signServer(secret, gone)]) {
      const { html } = await page(guild, proof);
      expect(html).not.toContain("Harbor Club");
    }
    expect(match).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});

describe("a server the bot has left", () => {
  const listing = (...ids: string[]) =>
    outbound.mockImplementation(async (input) =>
      String(input).endsWith("/applications/@me")
        ? Response.json({ id: "100000000000000001" })
        : String(input).includes("/users/@me/guilds")
          ? Response.json(ids.map((id) => ({ id, name: `Club ${id}`, icon })))
          : new Response("{}", { status: 404 }),
    );
  const sync = async () => {
    const directory = namespace().getByName("member-directory");
    await directory.bootstrapGuildDirectory();
    await runInDurableObject(directory, (_, state) =>
      state.storage.kv.put("guild-sync", { after: "", next: 0, error: null }),
    );
    await runDurableObjectAlarm(directory);
  };

  it("keeps the names Discord lists, and removes the name and icon of a server no longer listed", async () => {
    listing(guild, gone);
    await sync();
    expect(await namespace().getByName(guild).serverBrand()).toEqual({
      name: `Club ${guild}`,
      icon: `/guild-icons/${guild}/${icon}.png`,
    });
    expect(await namespace().getByName(gone).serverBrand()).not.toBeNull();
    listing(guild);
    await sync();
    expect(await namespace().getByName(gone).serverBrand()).toBeNull();
    expect(await namespace().getByName(guild).serverBrand()).not.toBeNull();
    const { html } = await page(gone, signServer(secret, gone));
    expect(html).not.toContain("entry-server");
  });
  it("tells a returned server again after a pass that failed part-way", async () => {
    const stuck = "100000000000000009";
    listing(guild, gone, stuck);
    await sync();
    // The second server the bot left cannot be reached, so the pass stops after telling the first.
    const forget = Workshop.prototype.forgetServer;
    const spy = vi
      .spyOn(Workshop.prototype, "forgetServer")
      .mockImplementation(async function (this: Workshop) {
        const self = this as unknown as { ctx: DurableObjectState };
        if (self.ctx.id.name === stuck) throw new Error("Unreachable");
        await forget.call(this);
      });
    listing(guild);
    await sync();
    spy.mockRestore();
    expect(await namespace().getByName(gone).serverBrand()).toBeNull();
    listing(guild, gone);
    await sync();
    expect(await namespace().getByName(gone).serverBrand()).not.toBeNull();
    await runInDurableObject(namespace().getByName(gone), (_, state) =>
      expect(state.storage.kv.get("absent-since")).toBeUndefined(),
    );
  });
  it("writes only a name that may be shown", async () => {
    outbound.mockImplementation(async () =>
      Response.json([
        { id: guild, name: "evil.example", icon },
        { id: gone, name: 7, icon },
      ]),
    );
    await sync();
    expect(await namespace().getByName(guild).serverBrand()).toBeNull();
    expect(await namespace().getByName(gone).serverBrand()).toBeNull();
  });
});

describe("the signature on links the bot builds", () => {
  it("is never valid without a secret, or with one that is too short", () => {
    const proof = signServer(secret, guild);
    expect(validServerSignature(secret, guild, proof)).toBe(true);
    for (const value of [undefined, "", "too-short", secret.slice(0, 31)]) {
      expect(validServerSignature(value, guild, proof)).toBe(false);
      // A signature made with the weak secret itself is no better.
      if (value)
        expect(
          validServerSignature(value, guild, signServer(value, guild)),
        ).toBe(false);
    }
  });
  it("links an unknown server with no server and no signature", async () => {
    await runInDurableObject(
      namespace().getByName("links-for-nobody"),
      (_, state) => {
        expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
          "https://frontoffice.sharpen.here/games/g1",
        );
        state.storage.kv.put("guild-id", "not-a-server");
        const link = forServer(state.storage, () => webUrl("/games/g1"));
        expect(link).not.toContain("guild=");
        expect(link).not.toContain("sig=");
      },
    );
  });
  it("is fixed by a known answer, so links already posted keep verifying", () => {
    expect(signServer(secret, guild)).toBe("Y8oa24ndSwQvBITS0mq7pg");
  });
  it("is absent without a secret, or with one that is too short", () => {
    const keep = env.SESSION_SECRET;
    try {
      for (const value of [undefined, "", "too-short"]) {
        (env as { SESSION_SECRET?: string }).SESSION_SECRET = value;
        expect(linkSignature(guild)).toBeUndefined();
      }
    } finally {
      (env as { SESSION_SECRET?: string }).SESSION_SECRET = keep;
    }
  });
});
