import { describe, expect, it } from "vitest";
import type { HostRole } from "../src/hosts";
import {
  appHref,
  hostRewrite,
  legacyAppUrl,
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
  it("is off in single-host mode, in the Activity and while the apex owns every page", () => {
    expect(hostRewrite(at("sharpen.example", "/"), false, ALL)).toBeUndefined();
    expect(hostRewrite(at("sharpen.here", "/"), true, ALL)).toBeUndefined();
    expect(
      hostRewrite(at("sharpen.here", "/"), false, APEX_ONLY),
    ).toBeUndefined();
    expect(hostRewrite(at("sharpen.here", "/"), false)).toBeUndefined();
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
      at("gameday.sharpen.here", "/"),
      false,
      GAMEDAY_OWNS,
    );
    const input = (host: string, path: string) =>
      urlOf(rewrite?.input?.({ url: at(host, path) }));
    expect(input("gameday.sharpen.here", "/?guild=1").pathname).toBe(
      "/apps/gameday",
    );
    expect(input("gameday.sharpen.here", `/${GAME}`).pathname).toBe(
      `/apps/gameday/${GAME}`,
    );
    const output = (path: string) =>
      urlOf(rewrite?.output?.({ url: at("gameday.sharpen.here", path) })).href;
    expect(output("/apps/gameday?guild=1")).toBe(
      "https://gameday.sharpen.here/?guild=1",
    );
    expect(output(`/apps/gameday/${GAME}`)).toBe(
      `https://gameday.sharpen.here/${GAME}`,
    );
    // Not owned by a page host: stays on the apex.
    expect(output("/dashboard")).toBe("https://sharpen.here/dashboard");
    // A path that cannot map back keeps its internal form on its owner.
    expect(output("/apps/gameday/team/lineup")).toBe(
      "https://gameday.sharpen.here/apps/gameday/team/lineup",
    );
  });

  it("round trips every internal path on its owner's host", () => {
    for (const path of PATHS) {
      const rewrite = hostRewrite(at("sharpen.here", "/"), false, ALL);
      const out = rewrite?.output?.({ url: at("sharpen.here", path) });
      expect(out).toBeDefined();
      const back = urlOf(rewrite?.input?.({ url: urlOf(out) }));
      expect(back.pathname, path).toBe(path);
    }
  });
});

describe("client host links", () => {
  it("leaves every link on the apex while the apex owns every page", () => {
    expect(appHref("/apps/sharpening?guild=1")).toBe(
      "https://sharpen.here/apps/sharpening?guild=1",
    );
    expect(appHref("/apps/gameday?guild=1", GAMEDAY_OWNS)).toBe(
      "https://gameday.sharpen.here/?guild=1",
    );
  });

  it("signs in on /signin until the auth host serves", () => {
    const loc = { origin: "https://sharpen.here", hostname: "sharpen.here" };
    expect(signInHref("/apps?x=1", loc, false)).toBe(
      "/signin?next=%2Fapps%3Fx%3D1",
    );
    expect(signInHref("/apps", loc, true)).toBe("/signin?next=%2Fapps");
    expect(signedOutHref(loc)).toBe("/");
  });

  it("signs in on the auth host, or in place in an installed window, once auth serves", () => {
    const game = {
      origin: "https://gameday.sharpen.here",
      hostname: "gameday.sharpen.here",
    };
    expect(signInHref("/apps/gameday", game, false, ALL)).toBe(
      "https://auth.sharpen.here/?next=%2Fapps%2Fgameday",
    );
    expect(signInHref("/apps/gameday", game, true, ALL)).toBe(
      "/auth/discord?next=%2Fapps%2Fgameday",
    );
    const admin = {
      origin: "https://admin.sharpen.here",
      hostname: "admin.sharpen.here",
    };
    expect(signInHref("/dashboard", admin, true, ALL)).toBe(
      "https://auth.sharpen.here/?next=%2Fdashboard",
    );
    expect(signedOutHref(game, ALL)).toBe("https://auth.sharpen.here/");
    const single = {
      origin: "https://sharpen.example",
      hostname: "sharpen.example",
    };
    expect(signInHref("/x", single, true, ALL)).toBe("/signin?next=%2Fx");
  });
});

describe("legacy app paths on the apex", () => {
  it("do not move while the apex owns them", () => {
    expect(legacyAppUrl(at("sharpen.here", "/apps/gameday"))).toBeNull();
  });
  it("move to the app's host once it serves, keeping the query", () => {
    expect(
      legacyAppUrl(
        at("sharpen.here", `/apps/gameday/${GAME}?guild=1`),
        GAMEDAY_OWNS,
      )?.href,
    ).toBe(`https://gameday.sharpen.here/${GAME}?guild=1`);
    expect(
      legacyAppUrl(at("sharpen.here", "/apps/sharpening"), GAMEDAY_OWNS),
    ).toBeNull();
    expect(
      legacyAppUrl(at("gameday.sharpen.here", "/apps/gameday"), GAMEDAY_OWNS),
    ).toBeNull();
    expect(
      legacyAppUrl(at("sharpen.example", "/apps/gameday"), ALL),
    ).toBeNull();
  });
});
