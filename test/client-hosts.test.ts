import { describe, expect, it } from "vitest";
import {
  type HostRole,
  loginReturnUrl,
  OAUTH_START,
  originOf,
} from "../src/hosts";
import {
  appHref,
  hostRewrite,
  legacyAppUrl,
  legacyNotice,
  signedOutHref,
  signInHref,
} from "../web/hosts";

const GAME = "0123abcd-0123-4abc-8abc-0123456789ab";
const PATHS = [
  "/",
  "/dashboard",
  "/sessions",
  "/settings",
  "/settings/team",
  "/teams/abc",
  "/games",
  `/games/${GAME}`,
  "/profile",
  "/apps",
  "/apps/gameday",
  "/apps/gameday/team/lineup",
  `/apps/gameday/${GAME}`,
  "/apps/sharpening",
  "/apps/player",
  "/apps/player/schedule",
  "/s/0123456789AB",
  "/events/e1",
];
const APEX_ONLY = new Set<HostRole>(["apex"]);
const GAMEDAY_OWNS = new Set<HostRole>(["apex", "gameday"]);
const ALL = new Set<HostRole>([
  "apex",
  "go",
  "auth",
  "home",
  "admin",
  "gameday",
  "player",
  "sharpening",
]);

const urlOf = (v: string | URL | undefined) => new URL(v as string | URL);
const at = (host: string, path: string) => new URL(`https://${host}${path}`);

describe("client host rewrite", () => {
  it("is off in single-host mode, in the Activity and while the apex owns every page, and on by default", () => {
    expect(hostRewrite(at("sharpen.example", "/"), false, ALL)).toBeUndefined();
    expect(hostRewrite(at("sharpen.here", "/"), true, ALL)).toBeUndefined();
    expect(
      hostRewrite(at("sharpen.here", "/"), false, APEX_ONLY),
    ).toBeUndefined();
    expect(hostRewrite(at("sharpen.here", "/"), false)).toBeDefined();
  });

  it("is the identity on the apex whatever the table says", () => {
    const rewrite = hostRewrite(at("sharpen.here", "/"), false, GAMEDAY_OWNS);
    for (const path of PATHS) {
      if (path.startsWith("/apps/gameday")) continue;
      const url = at("sharpen.here", `${path}?a=1#h`);
      expect(urlOf(rewrite?.input?.({ url })).href, path).toBe(url.href);
    }
    const apex = hostRewrite(at("sharpen.here", "/"), false, ALL);
    for (const path of PATHS) {
      const url = at("sharpen.here", `${path}?a=1`);
      expect(urlOf(apex?.input?.({ url })).href, path).toBe(url.href);
    }
  });

  it("maps an app that owns its host, both ways", () => {
    const rewrite = hostRewrite(
      at("rally.sharpen.here", "/"),
      false,
      GAMEDAY_OWNS,
    );
    const input = (host: string, path: string) =>
      urlOf(rewrite?.input?.({ url: at(host, path) }));
    expect(input("rally.sharpen.here", "/?guild=1").pathname).toBe(
      "/apps/gameday",
    );
    expect(input("rally.sharpen.here", `/${GAME}`).pathname).toBe(
      `/apps/gameday/${GAME}`,
    );
    const output = (path: string) =>
      urlOf(rewrite?.output?.({ url: at("rally.sharpen.here", path) })).href;
    expect(output("/apps/gameday?guild=1")).toBe(
      "https://rally.sharpen.here/?guild=1",
    );
    expect(output(`/apps/gameday/${GAME}`)).toBe(
      `https://rally.sharpen.here/${GAME}`,
    );
    // Not owned by a page host: stays on the apex.
    expect(output("/dashboard")).toBe("https://sharpen.here/dashboard");
    // A path that cannot map back keeps its internal form on its owner.
    expect(output("/apps/gameday/team/lineup")).toBe(
      "https://rally.sharpen.here/apps/gameday/team/lineup",
    );
  });

  it("puts every internal path at its exact public address and reads it back", () => {
    const rewrite = hostRewrite(at("sharpen.here", "/"), false, ALL);
    const expected: Record<string, string> = {
      "/": "https://sharpen.here/",
      "/dashboard": "https://frontoffice.sharpen.here/",
      "/settings/team": "https://frontoffice.sharpen.here/settings/team",
      "/profile": "https://stride.sharpen.here/profile",
      "/apps": "https://home.sharpen.here/",
      "/apps/gameday": "https://rally.sharpen.here/",
      "/apps/gameday/team/lineup":
        "https://rally.sharpen.here/apps/gameday/team/lineup",
      [`/apps/gameday/${GAME}`]: `https://rally.sharpen.here/${GAME}`,
      "/apps/sharpening": "https://grind.sharpen.here/",
      "/apps/player": "https://stride.sharpen.here/",
      "/apps/player/schedule":
        "https://stride.sharpen.here/apps/player/schedule",
      "/s/0123456789AB": "https://grind.sharpen.here/s/0123456789AB",
      "/events/e1": "https://frontoffice.sharpen.here/events/e1",
    };
    for (const [path, href] of Object.entries(expected)) {
      const out = urlOf(rewrite?.output?.({ url: at("sharpen.here", path) }));
      expect(out.href, path).toBe(href);
      expect(urlOf(rewrite?.input?.({ url: out })).pathname, path).toBe(path);
    }
    for (const path of PATHS) {
      const out = rewrite?.output?.({ url: at("sharpen.here", path) });
      expect(out, path).toBeDefined();
      expect(urlOf(rewrite?.input?.({ url: urlOf(out) })).pathname, path).toBe(
        path,
      );
    }
  });

  it("keeps an installed apex window's app links on the apex", () => {
    const apex = at("sharpen.here", "/");
    const installed = hostRewrite(apex, false, ALL, true);
    const tab = hostRewrite(apex, false, ALL, false);
    const out = (rewrite: typeof tab, path: string) =>
      urlOf(rewrite?.output?.({ url: at("sharpen.here", path) })).href;
    expect(out(installed, "/apps/gameday?guild=1#x")).toBe(
      "https://sharpen.here/apps/gameday?guild=1#x",
    );
    expect(out(installed, "/apps/player/schedule")).toBe(
      "https://sharpen.here/apps/player/schedule",
    );
    expect(out(tab, "/apps/gameday?guild=1#x")).toBe(
      "https://rally.sharpen.here/?guild=1#x",
    );
    expect(out(installed, "/dashboard")).toBe(
      "https://frontoffice.sharpen.here/",
    );
  });

  it("works on dev hosts with a port", () => {
    const rewrite = hostRewrite(at("sharpen.localhost:8787", "/"), false, ALL);
    const out = urlOf(
      rewrite?.output?.({ url: at("sharpen.localhost:8787", "/apps/gameday") }),
    );
    expect(out.href).toBe("https://rally.sharpen.localhost:8787/");
    expect(urlOf(rewrite?.input?.({ url: out })).href).toBe(
      "https://rally.sharpen.localhost:8787/apps/gameday",
    );
    expect(
      legacyAppUrl(
        at("sharpen.localhost:8787", "/apps/gameday?guild=1"),
        GAMEDAY_OWNS,
      )?.href,
    ).toBe("https://rally.sharpen.localhost:8787/?guild=1");
  });
});

describe("client host links", () => {
  it("leaves every link on the apex while the apex owns every page", () => {
    expect(appHref("/apps/sharpening?guild=1", APEX_ONLY)).toBe(
      "https://sharpen.here/apps/sharpening?guild=1",
    );
    expect(appHref("/apps/sharpening?guild=1")).toBe(
      "https://grind.sharpen.here/?guild=1",
    );
    expect(appHref("/apps/gameday?guild=1", GAMEDAY_OWNS)).toBe(
      "https://rally.sharpen.here/?guild=1",
    );
  });

  it("builds the event link exactly as the old template did while the apex owns every page", () => {
    const guild = "123";
    const event = "e 1/2";
    const old = `https://sharpen.here/apps/sharpening?guild=${guild}&event=${encodeURIComponent(event)}`;
    expect(
      appHref(
        `/apps/sharpening?guild=${guild}&event=${encodeURIComponent(event)}`,
        APEX_ONLY,
      ),
    ).toBe(old);
    expect(
      appHref(`/apps/sharpening?guild=${guild}&event=ev1`, APEX_ONLY),
    ).toBe("https://sharpen.here/apps/sharpening?guild=123&event=ev1");
  });

  it("signs in on /signin until the auth host serves", () => {
    const loc = { origin: "https://sharpen.here", hostname: "sharpen.here" };
    expect(signInHref("/apps?x=1", loc, APEX_ONLY)).toBe(
      "/signin?next=%2Fapps%3Fx%3D1",
    );
    expect(signedOutHref(loc, APEX_ONLY)).toBe("/");
    expect(signInHref("/apps?x=1", loc)).toBe(
      "https://auth.sharpen.here/?next=%2Fapps%3Fx%3D1",
    );
    expect(signedOutHref(loc)).toBe("https://auth.sharpen.here/");
  });

  it("sends an installed apex window to auth, and keeps single-host mode on its origin", () => {
    const loc = { origin: "https://sharpen.here", hostname: "sharpen.here" };
    expect(signInHref("/apps", loc)).toBe(
      "https://auth.sharpen.here/?next=%2Fapps",
    );
    const single = {
      origin: "https://sharpen.example",
      hostname: "sharpen.example",
    };
    expect(signInHref("/apps", single)).toBe("/signin?next=%2Fapps");
  });

  it("sends every role to auth, never to its own /auth/discord", () => {
    for (const role of Object.keys(OAUTH_START) as HostRole[]) {
      const hostname = new URL(originOf("https://sharpen.here", role)).hostname;
      const loc = { origin: `https://${hostname}`, hostname };
      expect(signInHref("/x", loc, ALL), role).toBe(
        "https://auth.sharpen.here/?next=%2Fx",
      );
    }
  });

  it("returns to the same install for sign-in and local navigation, and opens other apps at their branded addresses", () => {
    for (const [old, path, local] of [
      ["gameday", `/apps/gameday/${GAME}`, `/${GAME}`],
      ["player", "/apps/player/schedule", "/apps/player/schedule"],
      ["sharpening", "/s/0123456789AB", "/s/0123456789AB"],
      ["admin", "/sessions", "/sessions"],
    ] as const) {
      const install = at(`${old}.sharpen.here`, "/");
      const signIn = new URL(signInHref(path + "?guild=1", install));
      expect(signIn.hostname).toBe("auth.sharpen.here");
      expect(
        loginReturnUrl(signIn.searchParams.get("next") ?? "", signIn.origin),
      ).toBe(install.origin + local + "?guild=1");
      const router = hostRewrite(install, false, ALL);
      expect(
        urlOf(
          router?.output?.({ url: new URL(path + "?guild=1#ice", install) }),
        ).href,
      ).toBe(install.origin + local + "?guild=1#ice");
      const other = old === "player" ? "/apps/gameday" : "/apps/player";
      expect(
        urlOf(router?.output?.({ url: new URL(other, install) })).hostname,
      ).toBe(old === "player" ? "rally.sharpen.here" : "stride.sharpen.here");
    }
    expect(
      loginReturnUrl("/apps?legacyInstall=1", "https://auth.sharpen.here"),
    ).toBe("https://home.sharpen.here/");
  });

  it("signs in on the auth host once auth serves", () => {
    const game = {
      origin: "https://rally.sharpen.here",
      hostname: "rally.sharpen.here",
    };
    expect(signInHref("/apps/gameday", game, ALL)).toBe(
      "https://auth.sharpen.here/?next=%2Fapps%2Fgameday",
    );
    const admin = {
      origin: "https://frontoffice.sharpen.here",
      hostname: "frontoffice.sharpen.here",
    };
    expect(signInHref("/dashboard", admin, ALL)).toBe(
      "https://auth.sharpen.here/?next=%2Fdashboard",
    );
    expect(signedOutHref(game, ALL)).toBe("https://auth.sharpen.here/");
    const single = {
      origin: "https://sharpen.example",
      hostname: "sharpen.example",
    };
    expect(signInHref("/x", single, ALL)).toBe("/signin?next=%2Fx");
  });
});

describe("legacy app paths on the apex", () => {
  it("move a team view to the Game Day host as it is, and Player to its host", () => {
    expect(
      legacyAppUrl(
        at("sharpen.here", "/apps/gameday/team/lineup?guild=1"),
        GAMEDAY_OWNS,
      )?.href,
    ).toBe("https://rally.sharpen.here/apps/gameday/team/lineup?guild=1");
    const player = new Set<HostRole>(["apex", "player"]);
    expect(
      legacyAppUrl(at("sharpen.here", "/apps/player/schedule"), player)?.href,
    ).toBe("https://stride.sharpen.here/apps/player/schedule");
    expect(legacyAppUrl(at("sharpen.here", "/apps/player"), player)?.href).toBe(
      "https://stride.sharpen.here/",
    );
    expect(
      legacyAppUrl(at("sharpen.here", "/apps/player"), APEX_ONLY),
    ).toBeNull();
    expect(legacyAppUrl(at("sharpen.here", "/apps"), ALL)).toBeNull();
    expect(legacyAppUrl(at("sharpen.here", "/apps/unknown"), ALL)).toBeNull();
  });

  it("do not move while the apex owns them", () => {
    expect(
      legacyAppUrl(at("sharpen.here", "/apps/gameday"), APEX_ONLY),
    ).toBeNull();
  });
  it("move to the app's host once it serves, keeping the query", () => {
    expect(
      legacyAppUrl(
        at("sharpen.here", `/apps/gameday/${GAME}?guild=1`),
        GAMEDAY_OWNS,
      )?.href,
    ).toBe(`https://rally.sharpen.here/${GAME}?guild=1`);
    expect(
      legacyAppUrl(at("sharpen.here", "/apps/sharpening"), GAMEDAY_OWNS),
    ).toBeNull();
    expect(
      legacyAppUrl(at("rally.sharpen.here", "/apps/gameday"), GAMEDAY_OWNS),
    ).toBeNull();
    expect(
      legacyAppUrl(at("sharpen.example", "/apps/gameday"), ALL),
    ).toBeNull();
  });
});

describe("legacy notice", () => {
  const old = "https://sharpen.here/apps/gameday/team/lineup";
  it("redirects a tab, shows a notice in an installed window, and does nothing when embedded", () => {
    const tab = legacyNotice(old, false, false, GAMEDAY_OWNS);
    expect(tab.action).toBe("redirect");
    expect(tab.action === "redirect" && tab.target.href).toBe(
      "https://rally.sharpen.here/apps/gameday/team/lineup",
    );
    const installed = legacyNotice(old, false, true, GAMEDAY_OWNS);
    expect(installed.action === "notice" && installed.name).toBe("Rally");
    expect(installed.action === "notice" && installed.target.href).toBe(
      "https://rally.sharpen.here/apps/gameday/team/lineup",
    );
    expect(legacyNotice(old, true, false, GAMEDAY_OWNS).action).toBe("none");
    expect(legacyNotice(old, true, true, GAMEDAY_OWNS).action).toBe("none");
  });
  it("names Player from the app registry", () => {
    const notice = legacyNotice(
      "https://sharpen.here/apps/player",
      false,
      true,
      ALL,
    );
    expect(notice.action === "notice" && notice.name).toBe("Stride");
    expect(notice.action === "notice" && notice.target.hostname).toBe(
      "stride.sharpen.here",
    );
  });
  it("does nothing today, on the app's own host, or in single-host mode", () => {
    expect(legacyNotice(old, false, false, APEX_ONLY).action).toBe("none");
    expect(
      legacyNotice(
        "https://rally.sharpen.here/apps/gameday/team/lineup",
        false,
        false,
        ALL,
      ).action,
    ).toBe("none");
    expect(
      legacyNotice("https://sharpen.example/apps/gameday", false, false, ALL)
        .action,
    ).toBe("none");
  });
});
