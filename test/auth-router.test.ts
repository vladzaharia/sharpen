import { runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emblem } from "../src/accounts/art";
import { type AppServer, accountIdentity } from "../src/apps";
import { APP_NAMES } from "../src/core/app-names";
import { setModule } from "../src/core/module-registry";
import { Profiles } from "../src/profiles";
import { avatarUrl } from "../src/protocol";
import { signedInPage } from "../src/web-routes";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";

const at = (host: string, path: string) => `https://${host}${path}`;

let loginCsrf = "";
/** A signed-in browser: Discord answers the guild list and the role lookups with these permissions. */
async function login(permissions: string, avatar?: string) {
  // Role permission bits are cached for a minute.
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "Harbor", icon: null }]);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    const roles = /\/guilds\/(\d+)\/roles$/.exec(url)?.[1];
    if (roles)
      return Response.json([{ id: roles, name: "everyone", permissions }]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  const session = await signedIn(
    { id: userId, name: "Skater <b>", ...(avatar ? { avatar } : {}) },
    { origin: "https://auth.sharpen.here" },
  );
  loginCsrf = session.csrf;
  return session.cookie;
}
const sharpeningOff = async () => {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) =>
    setModule(state.storage, "sharpening", false, "test", 0),
  );
};
const where = async (url: string, cookie?: string) =>
  (
    await SELF.fetch(url, {
      headers: cookie ? { Cookie: cookie } : {},
      redirect: "manual",
    })
  ).headers.get("Location");
const HOMES = ["go.sharpen.here", "home.sharpen.here"];

// A day with no holiday on: pages are asserted in the chosen theme.
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: Date.parse("2027-04-15T20:00:00Z"),
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the routing rule", () => {
  it("sends no session to auth, with the way back", async () => {
    for (const host of HOMES)
      expect(await where(at(host, "/")), host).toBe(
        "https://auth.sharpen.here/?next=%2Fgo",
      );
    expect(await where(at("sharpen.here", `/go?guild=${guildId}`))).toBe(
      `https://auth.sharpen.here/?next=${encodeURIComponent(`/go?guild=${guildId}`)}&guild=${guildId}`,
    );
    // A valid next is what they were going to; a hostile one is dropped.
    expect(await where(at("go.sharpen.here", "/?next=%2Fhollows"))).toBe(
      "https://auth.sharpen.here/?next=%2Fhollows",
    );
    expect(
      await where(at("go.sharpen.here", "/?next=%2F%2Fevil.example")),
    ).toBe("https://auth.sharpen.here/?next=%2Fgo");
  });

  it("sends a valid next there, and a hostile next to the rule", async () => {
    await sharpeningOff();
    const cookie = await login("32");
    for (const host of HOMES) {
      expect(await where(at(host, "/?next=%2Fhollows"), cookie), host).toBe(
        "https://frontoffice.sharpen.here/hollows",
      );
      expect(
        await where(at(host, "/?next=https%3A%2F%2Fevil.example"), cookie),
        host,
      ).toBe(`https://frontoffice.sharpen.here/?guild=${guildId}`);
      expect(
        await where(at(host, "/?next=%2F%2Fevil.example"), cookie),
        host,
      ).toBe(`https://frontoffice.sharpen.here/?guild=${guildId}`);
    }
  });

  it("opens the one app a person has", async () => {
    await sharpeningOff();
    const cookie = await login("32");
    for (const host of [...HOMES, "sharpen.here"])
      expect(await where(at(host, "/go"), cookie), host).toBe(
        `https://frontoffice.sharpen.here/?guild=${guildId}`,
      );
  });

  it("shows My apps to a person with several apps, or no app at all", async () => {
    await workshop().bootstrap(guildId);
    const several = await login("32");
    for (const host of HOMES)
      expect(await where(at(host, "/"), several), host).toBe(
        "https://home.sharpen.here/?from=app",
      );
    // Not a member of any server: no app, not even the Player app.
    const none = await login("0");
    outbound.mockImplementation(async (input) => {
      if (String(input).includes("/users/@me/guilds")) return Response.json([]);
      throw new Error("Unexpected network request");
    });
    expect(await where(at("go.sharpen.here", "/"), none)).toBe(
      "https://home.sharpen.here/?from=app",
    );
    // My apps itself is served, not redirected.
    const base = await SELF.fetch(at("home.sharpen.here", "/?from=app"), {
      headers: { Cookie: several },
      redirect: "manual",
    });
    expect(base.status).toBe(200);
  });

  it("opens the Player app for a person whose only app it is", async () => {
    await workshop().bootstrap(guildId);
    const cookie = await login("0");
    for (const host of HOMES)
      expect(await where(at(host, "/"), cookie), host).toBe(
        `https://stride.sharpen.here/?guild=${guildId}`,
      );
    for (const url of [
      "https://home.sharpen.here/?from=app",
      "https://sharpen.example/apps/home?from=app",
    ]) {
      const page = await SELF.fetch(url, {
        headers: { Cookie: cookie },
        redirect: "manual",
      });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("<title>Sharpen Home</title>");
    }
  });

  it("sends a signed-out visit to My apps to auth and back to it", async () => {
    expect(await where(at("sharpen.here", "/apps"))).toBe(
      "https://home.sharpen.here/",
    );
    expect(await where(at("home.sharpen.here", "/"))).toBe(
      "https://auth.sharpen.here/?next=%2Fgo",
    );
  });
});

describe("the auth page", () => {
  it("pins the current account on a shared host and still honors a login destination", async () => {
    const cookie = await login("0");
    const url = "https://sharpen.example/account";
    const page = await SELF.fetch(url, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    const html = await page.text();
    expect(html).toContain("Signed in as");
    expect(html).toContain(
      'rel="manifest" href="/apps/auth/manifest.webmanifest"',
    );
    const manifest = await SELF.fetch(
      "https://sharpen.example/apps/auth/manifest.webmanifest",
      { headers: { Cookie: cookie } },
    );
    expect(await manifest.json()).toEqual(
      await (
        await SELF.fetch(
          "https://sharpen.example/apps/auth/manifest.webmanifest",
        )
      ).json(),
    );
    for (const host of ["auth", "frontoffice"]) {
      const other = await SELF.fetch(at(`${host}.sharpen.here`, "/account"), {
        headers: { Cookie: cookie },
        redirect: "manual",
      });
      expect(other.status).toBe(404);
    }
    expect(
      await where(
        "https://sharpen.example/signin?next=%2Fapps%2Fhome%3Ffrom%3Dapp",
        cookie,
      ),
    ).toBe("https://sharpen.example/apps/home?from=app");
  });
  it("offers the Discord button alone when signed out", async () => {
    const response = await SELF.fetch(at("auth.sharpen.here", "/"));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('href="/auth/discord?next=%2Fgo"');
    expect(html).toContain("button--discord");
    expect(html).not.toContain("Sign out");
    expect(html).not.toMatch(/href="\/(apps|dashboard)/);
  });

  it("names the person and offers sign-out when signed in", async () => {
    const hash = "a".repeat(32);
    const cookie = await login("0", hash);
    const response = await SELF.fetch(at("auth.sharpen.here", "/"), {
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(
      '<p class="sr-only">Signed in as Skater &#60;b&#62;</p>',
    );
    expect(html).toContain('action="/auth/logout"');
    expect(html).not.toContain("Continue with Discord");
    // The account leads to the app picker on its host.
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(links).toEqual([
      "#main",
      "https://sharpen.here/",
      "https://auth.sharpen.here/",
      "https://home.sharpen.here/?from=app",
      "https://auth.sharpen.here/?report=abuse",
      "https://auth.sharpen.here/?delete=account",
      "https://guides.sharpen.here/",
      "https://rinks.sharpen.here/",
      "https://guides.sharpen.here/start/apps",
      "https://sharpen.here/terms",
      "https://sharpen.here/privacy",
      "mailto:support@sharpen.here",
    ]);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "https://cdn.discordapp.com",
    );
  });

  it("shows the member's own profile only for a verified server", async () => {
    const cookie = await login("0");
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const profiles = new Profiles(state.storage.sql);
      profiles.ensure({
        id: userId,
        name: "Skater",
        roles: [],
        permissions: "0",
      });
      profiles.register(userId, {
        name: "Sam & Jo",
        number: "00",
        team: "Owls",
      });
    });
    const url = at("auth.sharpen.here", "/");
    expect(await (await SELF.fetch(url)).text()).not.toContain("Sam &#38; Jo");
    for (const path of ["", `?guild=${guildId}`]) {
      const html = await (
        await SELF.fetch(url + path, { headers: { Cookie: cookie } })
      ).text();
      expect(html).toContain("Sam &#38; Jo");
      expect(html).toContain(
        'aria-label="Sam &#38; Jo, 00, account"><span>00</span></a>',
      );
      if (path) {
        expect(html).toContain(
          `href="https://home.sharpen.here/?from=app&#38;guild=${guildId}"`,
        );
        expect(html).toContain(
          `href="https://home.sharpen.here/apps/me?guild=${guildId}"`,
        );
        expect(html).toContain("<small>Harbor</small>");
      } else {
        expect(html).not.toContain("<small>Harbor</small>");
        expect(html).not.toContain("My profile");
      }
    }
    const foreign = await (
      await SELF.fetch(`${url}?guild=100000000000000888`, {
        headers: { Cookie: cookie },
      })
    ).text();
    expect(foreign).toContain("Skater &#60;b&#62;");
    expect(foreign).not.toContain("Sam &#38; Jo");
    expect(foreign).not.toContain("<small>Harbor</small>");
    expect(foreign).not.toContain("My profile");
    expect(foreign).not.toContain("<span>00</span>");
    expect(foreign).toContain('href="https://home.sharpen.here/?from=app"');
    const list = (await (
      await SELF.fetch(at("home.sharpen.here", "/api/apps"), {
        headers: { Cookie: cookie },
      })
    ).json()) as { apps: { id: string; servers: AppServer[] }[] };
    expect(
      list.apps.find((a) => a.id === "player")?.servers[0]?.identity,
    ).toEqual({ name: "Sam & Jo", number: "00" });
  });

  it("escapes the registration and CSRF token without changing a single zero", async () => {
    const html = await signedInPage(
      { id: userId, name: "Discord", csrf: '"><script>' },
      "https://auth.sharpen.here",
      { guild: guildId, identity: { name: "Jo <svg>", number: "0" } },
    ).text();
    expect(html).toContain("Jo &#60;svg&#62;");
    expect(html).toContain("&#60;SVG&#62;</text>");
    expect(html).toContain('value="&#34;&#62;&#60;script&#62;"');
    expect(html).toContain('aria-label="Jo &#60;svg&#62;, 0, account"');
    expect(html).toContain("<span>0</span></a>");
    expect(html).not.toMatch(/<svg>|<SVG>|"><script>/);
  });

  it("shows only unambiguous details across verified servers", () => {
    const server = (name: string, number: string): AppServer => ({
      guildId,
      name: "Harbor",
      icon: null,
      context: "",
      today: false,
      identity: { name, number },
    });
    expect(accountIdentity([server("Sam", "00"), server("Sam", "00")])).toEqual(
      { name: "Sam", number: "00" },
    );
    expect(accountIdentity([server("Sam", "00"), server("Sam", "8")])).toEqual({
      name: "Sam",
      number: "",
    });
    expect(
      accountIdentity([server("Sam", "00"), server("Jo", "00")]),
    ).toBeUndefined();
  });

  it("names the requested app on sign-in and returns a signed-in person there", async () => {
    const cookie = await login("0");
    for (const [path, name, destination] of [
      ["/apps/player", APP_NAMES.player, "https://stride.sharpen.here/"],
      ["/apps/gameday", APP_NAMES.gameday, "https://rally.sharpen.here/"],
      ["/apps/sharpening", APP_NAMES.sharpening, "https://grind.sharpen.here/"],
      [
        "/settings",
        APP_NAMES.dashboard,
        "https://frontoffice.sharpen.here/settings",
      ],
    ] as const) {
      const url = at("auth.sharpen.here", `/?next=${encodeURIComponent(path)}`);
      expect(await (await SELF.fetch(url)).text()).toContain(
        `<h1 class="auth-big"><span>Sign in</span> <span>to ${name}</span></h1>`,
      );
      expect(await where(url, cookie)).toBe(destination);
    }
  });

  it("keeps /signin on the apex working, with next kept", async () => {
    expect(await where(at("sharpen.here", "/signin?next=%2Fhollows"))).toBe(
      "https://auth.sharpen.here/?next=%2Fhollows",
    );
  });

  it("sends every other path to the page that owns it", async () => {
    expect(await where(at("auth.sharpen.here", "/hollows?x=1"))).toBe(
      "https://frontoffice.sharpen.here/hollows?x=1",
    );
  });

  it("signs out from the auth page and shows the signed-out page after", async () => {
    const cookie = await login("0");
    const out = await SELF.fetch(at("auth.sharpen.here", "/auth/logout"), {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://auth.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ csrf: loginCsrf }),
      redirect: "manual",
    });
    expect(out.status).toBe(303);
    expect(out.headers.get("Location")).toBe("/");
    expect(out.headers.getSetCookie().join(";")).toContain("Max-Age=0");
    const after = await SELF.fetch(at("auth.sharpen.here", "/"));
    expect(await after.text()).toContain("Continue with Discord");
    // The old cookie is refused: the session was revoked, not only forgotten by the browser.
    const reused = await SELF.fetch(at("auth.sharpen.here", "/"), {
      headers: { Cookie: cookie },
    });
    expect(await reused.text()).toContain("Continue with Discord");
    expect(await where(at("go.sharpen.here", "/"), cookie)).toBe(
      "https://auth.sharpen.here/?next=%2Fgo",
    );
  });

  it("never frames the auth page, whatever the request asks", async () => {
    const cookie = await login("0");
    for (const path of ["/?frame_id=1", "/signin?frame_id=1"]) {
      for (const headers of [
        { Cookie: cookie } as Record<string, string>,
        { Cookie: cookie, "Sec-Fetch-Dest": "iframe" },
        {} as Record<string, string>,
      ]) {
        const response = await SELF.fetch(at("auth.sharpen.here", path), {
          headers,
          redirect: "manual",
        });
        expect(response.status, path).toBe(200);
        const csp = response.headers.get("Content-Security-Policy") ?? "";
        expect(csp, path).toContain("frame-ancestors 'none'");
        expect(csp, path).not.toContain("discord.com");
      }
    }
  });

  it("goes on to a valid next when already signed in, and says who is signed in without one", async () => {
    const cookie = await login("0");
    expect(
      await where(at("auth.sharpen.here", "/?next=%2Fhollows"), cookie),
    ).toBe("https://frontoffice.sharpen.here/hollows");
    expect(
      await where(at("sharpen.here", "/signin?next=%2Fhollows"), cookie),
    ).toBe("https://auth.sharpen.here/?next=%2Fhollows");
    expect(
      await where(at("auth.sharpen.here", "/?next=%2F%2Fevil.example"), cookie),
    ).toBe("https://go.sharpen.here/");
  });

  it("keeps a signed server link through to the sign-in page", async () => {
    const sig = "A".repeat(22);
    expect(
      await where(at("sharpen.here", `/go?guild=${guildId}&sig=${sig}`)),
    ).toBe(
      `https://auth.sharpen.here/?next=${encodeURIComponent(`/go?guild=${guildId}`)}&guild=${guildId}&sig=${sig}`,
    );
    expect(
      await where(at("sharpen.here", `/go?guild=${guildId}&sig=bad`)),
    ).toBe(
      `https://auth.sharpen.here/?next=${encodeURIComponent(`/go?guild=${guildId}`)}&guild=${guildId}`,
    );
  });
});

describe("avatar URL", () => {
  it("uses the picture when there is a hash, the default one otherwise", () => {
    const hash = "b".repeat(32);
    expect(avatarUrl("100000000000000004", hash)).toBe(
      "https://cdn.discordapp.com/avatars/100000000000000004/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png?size=128",
    );
    for (const none of [undefined, null, "", "not-a-hash"])
      expect(avatarUrl("100000000000000004", none)).toBe(
        "https://cdn.discordapp.com/embed/avatars/0.png",
      );
  });
});

describe("the redirect URI", () => {
  it("is the auth callback for every asking host", async () => {
    for (const host of [
      "",
      "auth.",
      "rally.",
      "go.",
      "frontoffice.",
      "gameday.",
      "admin.",
    ]) {
      const headers = { "CF-Connecting-IP": `203.0.113.${host.length + 1}` };
      let start = await SELF.fetch(`https://${host}sharpen.here/auth/discord`, {
        headers,
        redirect: "manual",
      });
      // A host that is not the auth host sends the visit there first.
      if (!start.headers.get("Location")?.startsWith("https://discord.com/"))
        start = await SELF.fetch(start.headers.get("Location") ?? "", {
          headers,
          redirect: "manual",
        });
      const target = new URL(
        start.headers.get("Location") ?? "https://none.invalid",
      );
      expect(target.searchParams.get("redirect_uri"), host).toBe(
        "https://auth.sharpen.here/auth/callback/discord",
      );
    }
  });
});

describe("script-free theme picker", () => {
  const origin = "https://auth.sharpen.here";
  const url = `${origin}/?next=%2Fapps%2Fgameday%3Fteam%3D109`;
  const save = (body: string, headers: Record<string, string> = {}) =>
    SELF.fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body,
    });
  it("renders the destination color and choices without inline styles or scripts", async () => {
    const response = await SELF.fetch(url, {
      headers: { Cookie: "sharpen_theme=pride" },
    });
    const html = await response.text();
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "style-src 'self'",
    );
    expect(html).toContain(
      'data-app="gameday" data-volume="loud" data-theme="pride"',
    );
    expect(html).toMatch(/name="theme" value="pride"[^>]* checked/);
    expect(html).toContain('id="theme-picker"');
    expect(html).toContain("/auth/discord?next=%2Fapps%2Fgameday%3Fteam%3D109");
    expect(html.match(/<script[^>]*>/g)).toEqual([
      '<script defer src="/entry/sign-in.js">',
      '<script defer src="/entry/theme.js">',
    ]);
    expect(html).not.toMatch(/<style| style=/);
    const css = await SELF.fetch(`${origin}/access.css`);
    const cssWithCookie = await SELF.fetch(`${origin}/access.css`, {
      headers: { Cookie: "sharpen_theme=team" },
    });
    const styles = await css.text();
    expect(styles).toBe(await cssWithCookie.text());
    expect(styles).toContain("--theme-paint: #ff87ad");
    expect(styles).toContain("--theme-paint: #ff5064");
  });
  it("changes only the appearance cookie and returns to this same sign-in", async () => {
    const response = await save("theme=pride");
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${url}#theme-open`);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Set-Cookie")).toBe(
      "sharpen_theme=pride; Domain=sharpen.here; Path=/; Max-Age=31536000; Secure; SameSite=Lax",
    );
  });
  it("ignores untrusted and malformed submissions", async () => {
    for (const response of [
      await save("theme=pride", { Origin: "https://stride.sharpen.here" }),
      await save("theme=app", { "Sec-Fetch-Site": "same-site" }),
      await save("theme=lime", { "Content-Type": "text/plain" }),
      await save("theme=team&theme=app"),
      await save("icon=team-light&theme=app"),
      await save("icon=pride&icon=lime"),
      await save("icon=../../image"),
      await save("theme=team&next=//evil.example/"),
      await save("theme=__proto__"),
      await save("theme=%23123664"),
      await save(`theme=${"a".repeat(80)}`),
    ]) {
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.headers.has("Location")).toBe(false);
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
  });
  it("keeps the account favicon fixed even with a legacy icon cookie", async () => {
    const response = await save("icon=pride");
    expect(response.status).toBe(400);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    const html = await (
      await SELF.fetch(url, {
        headers: { Cookie: "sharpen_theme=team-light; sharpen_icon=pride" },
      })
    ).text();
    expect(html).toContain('data-theme="team-light" data-scheme="light"');
    expect(html).not.toMatch(/App icon|name="icon"|\/editions\/pride/);
    expect(html).toContain(
      'name="theme" value="team-light" data-scheme="light" checked',
    );
    expect(html).toContain(
      'type="image/svg+xml" sizes="any" href="/app-icons/auth/favicon.svg"',
    );
    expect(html).toContain(
      '<svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">',
    );
    expect(html).toContain(emblem({ app: "gameday" }));
    expect(html).not.toContain("/app-icons/gameday/editions/");
    expect(html.match(/<script[^>]*>/g)).toEqual([
      '<script defer src="/entry/sign-in.js">',
      '<script defer src="/entry/theme.js">',
    ]);
    expect(html).not.toMatch(/<style| style=/);
  });
});
