import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { nativeUpdateHref } from "../src/core/native-client";
import { devicePage, openInApp } from "../src/core/page-link";
import { publicUrl } from "../src/hosts";
import { nativeDestination } from "../src/native-apps";
import certificates from "../src/native-certificates.json" with {
  type: "json",
};
import { CANONICAL_ORIGIN } from "../src/origin";
import { guildId } from "./helpers";

const android = "/.well-known/assetlinks.json";
const apple = "/.well-known/apple-app-site-association";
const order = [
  ["player", "stride", "Stride"],
  ["gameday", "rally", "Rally"],
] as const;

describe("verified app domains", () => {
  it.each([
    ["/apps/sharpening/sessions", "session=s1"],
    ["/games/g1", "part=lineup&line=2"],
    ["/profile", "id=100000000000000041"],
    ["/players", "team=t1&player=p1"],
  ])(
    "shares the selected record from an installed web app at %s",
    (path, target) => {
      const next = `${path}?guild=${guildId}&${target}`;
      const href = publicUrl(next, CANONICAL_ORIGIN);
      const here = new URL(`${href}&sig=ignored&action=save&code=local`);
      expect(devicePage(here)).toMatchObject({ next, href });
      expect(openInApp(here, "Android")).toBeUndefined();
    },
  );

  it("carries a side only when there is one of that name, on a page of its app", () => {
    const of = (path: string) =>
      devicePage(new URL(publicUrl(path, CANONICAL_ORIGIN)))?.next;
    for (const side of [
      "settings%2Fduties",
      "credits",
      "rink%2Fr1%2Fdoors",
      "settings%2Ftrips%2Ftrips%2Fdrive%2Fgame-g1",
      "sub-requests",
      "reminders",
      "duties%2Ft1",
      "trips%2Ftimes",
      "kit%2Fbag%2Fgame-g1",
      "kit%2Frink",
    ])
      expect(of(`/apps/player/schedule?side=${side}`)).toBe(
        `/apps/player/schedule?side=${side}`,
      );
    for (const side of [
      "settings",
      "sub-requests",
      "reminders",
      "trips%2Ftimes",
      "credits%2Ft1",
      "blocked",
      "rink%2Fr1",
    ])
      expect(of(`/apps/gameday/team/players?side=${side}`)).toBe(
        `/apps/gameday/team/players?side=${side}`,
      );
    for (const side of [
      "evil",
      "settings%22%5D",
      "credits%2F..%2Fx",
      "a%2Fb%2Fc%2Fd%2Fe%2Ff",
      "",
      "Sub-requests",
      "SETTINGS",
      "sub%2Frequests",
      "%2Fsub-requests",
      "sub--requests",
      "-sub-requests",
      "sub-requests-",
      "__proto__",
      "constructor",
    ])
      for (const page of [
        "/apps/player/schedule",
        "/apps/gameday/team/players",
      ])
        expect(of(`${page}?side=${side}`)).toBe(page);
    // The other app's sides, and an app that has none of these.
    for (const side of ["duties%2Ft1", "profile", "messages"])
      expect(of(`/apps/gameday/team/players?side=${side}`)).toBe(
        "/apps/gameday/team/players",
      );
    expect(of("/players?side=settings")).toBe("/players");
    expect(of("/players?side=person%2Fp1")).toBe("/players?side=person%2Fp1");
    expect(of("/teams?side=record%2Ft1%2Fp1")).toBe(
      "/teams?side=record%2Ft1%2Fp1",
    );
    expect(of("/league?side=league%2Ft1%2Fschedule")).toBe(
      "/league?side=league%2Ft1%2Fschedule",
    );
    expect(of("/apps/sharpening?side=find")).toBe("/apps/sharpening?side=find");
  });

  it("opens an app at the panel that is open beside the page", () => {
    for (const [app, page] of order) {
      const here = new URL(
        publicUrl(`/apps/${app}?side=sub-requests`, CANONICAL_ORIGIN),
      );
      const link = openInApp(here, "Android");
      expect(link?.href).toContain("side=sub-requests");
      expect(link?.href).toContain(`package=here.sharpen.${page};`);
    }
  });

  it("shares the old address of one's own profile as its page in Stride", () => {
    const here = new URL(
      publicUrl(`/profile?guild=${guildId}`, CANONICAL_ORIGIN),
    );
    const next = `/apps/player/me?guild=${guildId}`;
    expect(devicePage(here)).toMatchObject({
      app: "player",
      next,
      href: publicUrl(next, CANONICAL_ORIGIN),
    });
  });

  it("does not share a label, handoff, or ambiguous team selection", () => {
    for (const path of [
      "/s/123456789012",
      "/native/callback",
      "/signin",
      "/apps/gameday/team/players?team=a&team=b",
    ])
      expect(
        devicePage(new URL(publicUrl(path, CANONICAL_ORIGIN))),
      ).toBeUndefined();
  });

  it.each([
    ["stride", "/apps/player/hone", "section=0&detail=2s"],
    ["stride", "/apps/player/games/g1", "line=1&detail=lineup"],
    ["stride", "/apps/player/rink-guides/iceplex", "place=2"],
    ["rally", "/apps/gameday/rink-guides/iceplex", "place=2"],
    ["stride", "/apps/player/schedule", "kit=bag&trip=game-g2"],
    ["stride", "/apps/player/settings", "preference=trips.drive&trip=game-g1"],
    ["rally", "/apps/gameday/team/players", "player=p1"],
    ["rally", "/apps/gameday/team/players", "detail=add"],
    ["rally", "/apps/gameday/team/subs", "detail=add&person=x1"],
    [
      "rally",
      "/apps/gameday/512ac50d-ab20-451e-b6cb-773256cd4ff7",
      "tab=lineup&place=player-p1",
    ],
  ] as const)(
    "opens the exact %s subpage on a verified host after sign-in",
    async (app, path, selectors) => {
      const next = `${path}?guild=${guildId}&team=t1&${selectors}`;
      const href = publicUrl(next, CANONICAL_ORIGIN);
      const here = new URL(
        `${href}&code=private&widget=device&legacyInstall=1#local`,
      );
      expect(devicePage(here)).toMatchObject({ href, next });
      expect(nativeDestination(app, next)).toBe(next);
      const android = openInApp(here, "Android");
      expect(android?.app).toBe(app === "stride" ? "player" : "gameday");
      expect(android?.href).toBe(
        `intent://${href.slice(8)}#Intent;scheme=https;package=here.sharpen.${app};S.browser_fallback_url=${encodeURIComponent(href)};end`,
      );
      // The Safari banner opens the public HTTPS URL itself.
      expect(openInApp(here, "iPhone")).toBeUndefined();
      expect(devicePage(new URL(href))?.next).toBe(next);
      const signIn = new URL(publicUrl("/signin", CANONICAL_ORIGIN));
      signIn.searchParams.set("next", next);
      const login = await SELF.fetch(signIn.href, {
        headers: {
          "User-Agent": `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 iOS ${app === "stride" ? "Stride" : "Rally"}`,
        },
      });
      expect(await login.text()).toContain(encodeURIComponent(next));
    },
  );
  it.each(order)(
    "returns Account and My apps to the installed %s app with the same server",
    async (id, _app, name) => {
      const host = new URL(publicUrl("/signin", CANONICAL_ORIGIN));
      for (const next of ["/go", "/apps?from=app"]) {
        host.searchParams.set("next", next);
        host.searchParams.set("guild", guildId);
        const response = await SELF.fetch(host.href, {
          headers: {
            "User-Agent": `Mozilla/5.0 SharpenNative/1 Android ${name} direct`,
          },
        });
        expect(response.status).toBe(200);
        const html = await response.text();
        expect(html).toContain(
          `/auth/discord?next=${encodeURIComponent(`/apps/${id}?guild=${guildId}`)}`,
        );
      }
    },
  );
  it.each(order)(
    "associates only %s pages and the sign-in link",
    async (id, app, name) => {
      const base = new URL(publicUrl(`/apps/${id}`, CANONICAL_ORIGIN));
      const read = (path: string) =>
        SELF.fetch(new URL(path, base).href, { redirect: "manual" });
      const appleResponse = await read(apple);
      const assetLinks = await read(android);
      for (const response of [assetLinks, appleResponse]) {
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toContain(
          "application/json",
        );
        expect(response.headers.has("Location")).toBe(false);
        expect(response.headers.has("Set-Cookie")).toBe(false);
      }
      const bundle = `here.sharpen.${app}`;
      const owner = `48H7CLBV8Y.${bundle}`;
      const ios = await appleResponse.json<{
        webcredentials: { apps: string[] };
        applinks: {
          details: {
            appIDs: string[];
            components: Record<string, unknown>[];
          }[];
        };
      }>();
      expect(ios.webcredentials.apps).toEqual([owner]);
      expect(ios.applinks.details).toHaveLength(1);
      const rule = ios.applinks.details[0];
      if (!rule) throw new Error("Expected a verified app");
      expect(rule.appIDs).toEqual([owner]);
      // Apple treats a missing query item as empty. A bare "*" in the
      // first exclusion would keep even ordinary Calendar links in Safari.
      expect(rule.components).toEqual([
        { "?": { frame_id: "?*" }, exclude: true },
        { "?": { legacyInstall: "?*" }, exclude: true },
        { "/": "/profile", "?": { id: "?*" }, exclude: true },
        { "/": "/native/callback" },
        { "/": "/" },
        { "/": `/apps/${id}` },
        { "/": `/apps/${id}/*` },
        {
          "/":
            app === "stride"
              ? "/profile"
              : "/????????-????-????-????-????????????",
        },
      ]);
      expect(await assetLinks.json()).toEqual([
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: bundle,
            sha256_cert_fingerprints: [certificates[app]],
          },
        },
      ]);
      expect(certificates[app]).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
      expect(
        new Set([certificates.stride, certificates.rally, certificates.fdroid])
          .size,
      ).toBe(3);
      expect(nativeDestination(app, `/go?guild=${guildId}`)).toBe(
        `/apps/${id}?guild=${guildId}`,
      );
      const agent = `Mozilla/5.0 SharpenNative/1 Android ${name} `;
      expect(nativeUpdateHref(id, base, `${agent}direct`)).toBe(
        new URL("/native/updates", base).href,
      );
      for (const value of ["play", "fdroid", "direct release", ""])
        expect(nativeUpdateHref(id, base, agent + value)).toBeNull();
      expect(
        nativeUpdateHref(id, new URL(CANONICAL_ORIGIN), `${agent}direct`),
      ).toBeNull();
    },
  );

  it("does not give the other products, old aliases or untrusted hosts app associations", async () => {
    for (const host of [
      "sharpen.here",
      "player.sharpen.here",
      "gameday.sharpen.here",
      "grind.sharpen.here",
      "auth.sharpen.here",
      "frontoffice.sharpen.here",
      "stride.example",
    ]) {
      for (const path of [apple, android, "/native/callback"]) {
        const response = await SELF.fetch(`https://${host}${path}`, {
          redirect: "manual",
        });
        expect(response.status).toBe(404);
      }
    }
  });
});

describe("a link shared from a pane", () => {
  it.each([
    "/apps/player/games/0b6f8a3e-7c1d-4a2b-9f4e-1a2b3c4d5e6f?detail=replies",
    "/apps/gameday/team/calendar?replies=event-1",
    "/apps/gameday/team/players?detail=asks",
    "/apps/gameday/team/subs?player=person-1",
    "/games/game-1?detail=result",
    "/league?part=review&change=change-1",
  ])("opens the same pane: %s", (path) => {
    const page = devicePage(new URL(path, CANONICAL_ORIGIN));
    const next = new URL(page?.next ?? "/", CANONICAL_ORIGIN);
    const asked = new URL(path, CANONICAL_ORIGIN);
    expect(next.pathname).toBe(asked.pathname);
    expect([...next.searchParams]).toEqual([...asked.searchParams]);
  });
});
