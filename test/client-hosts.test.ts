import { describe, expect, it, vi } from "vitest";
import { HOST_ROLES, loginReturnUrl, originOf } from "../src/hosts";
import {
  accountHref,
  hostRewrite,
  installedWindow,
  legacyNotice,
  signedOutHref,
  signInHref,
} from "../web/hosts";

const GAME = "0123abcd-0123-4abc-8abc-0123456789ab";
const apex = new URL("https://sharpen.here");
const resultUrl = (value: string | URL | undefined) => new URL(String(value));

describe("client host routing", () => {
  it.each(["fullscreen", "standalone", "browser"])(
    "recognizes %s windows at entry",
    (mode) => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === `(display-mode: ${mode})`,
      }));
      try {
        expect(installedWindow()).toBe(mode !== "browser");
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("opens Account on its own host or at the shared-host account page", () => {
    expect(accountHref("12", "https://stride.sharpen.here")).toBe(
      "https://auth.sharpen.here/?guild=12",
    );
    expect(accountHref("12", "http://127.0.0.1:8794")).toBe(
      "/account?guild=12",
    );
  });
  it("leaves routing to the app on single-host and embedded pages", () => {
    expect(
      hostRewrite(new URL("http://127.0.0.1:8787"), false),
    ).toBeUndefined();
    expect(hostRewrite(apex, true)).toBeUndefined();
  });

  it("keeps a pinned chooser inside Home’s scope without rewriting sibling apps", () => {
    const url = new URL(
      "http://127.0.0.1:8787/apps/home?from=app&guild=1#apps",
    );
    const rewrite = hostRewrite(url, false, true);
    const internal = resultUrl(rewrite?.input?.({ url }));
    expect(internal.pathname).toBe("/apps");
    expect(resultUrl(rewrite?.output?.({ url: internal })).href).toBe(url.href);
    const sibling = new URL("/apps/player/profile", url);
    expect(resultUrl(rewrite?.output?.({ url: sibling })).href).toBe(
      sibling.href,
    );
  });

  it("round trips public addresses without losing the server or fragment", () => {
    const rewrite = hostRewrite(apex, false);
    const addresses = {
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
      "/docs/admin/games": "https://guides.sharpen.here/admin/games",
    };
    for (const [path, href] of Object.entries(addresses)) {
      const suffix = "?guild=1#top";
      const url = new URL(path + suffix, apex);
      expect(resultUrl(rewrite?.input?.({ url })).href).toBe(url.href);
      const out = resultUrl(rewrite?.output?.({ url }));
      expect(out.href, path).toBe(href + suffix);
      expect(resultUrl(rewrite?.input?.({ url: out })).href).toBe(
        new URL(path + suffix, out.origin).href,
      );
    }
  });

  it("keeps app links in the scope of a window installed on the apex", () => {
    const rewrite = hostRewrite(apex, false, true);
    for (const path of [
      "/apps/player/schedule",
      `/apps/gameday/${GAME}?guild=1#top`,
    ]) {
      const url = new URL(path, apex);
      expect(resultUrl(rewrite?.output?.({ url })).href).toBe(url.href);
    }
    const url = new URL("/dashboard", apex);
    expect(resultUrl(rewrite?.output?.({ url })).href).toBe(
      "https://frontoffice.sharpen.here/",
    );
  });

  it("returns to the same install for sign-in and local navigation, and opens other apps at their branded addresses", () => {
    for (const [old, path, local] of [
      ["gameday", `/apps/gameday/${GAME}`, `/${GAME}`],
      ["player", "/apps/player/schedule", "/apps/player/schedule"],
      ["sharpening", "/s/0123456789AB", "/s/0123456789AB"],
      ["admin", "/sessions", "/sessions"],
    ] as const) {
      const install = new URL(`https://${old}.sharpen.here/`);
      const signIn = new URL(signInHref(`${path}?guild=1`, install));
      expect(signIn.hostname).toBe("auth.sharpen.here");
      expect(
        loginReturnUrl(signIn.searchParams.get("next") ?? "", signIn.origin),
      ).toBe(`${install.origin}${local}?guild=1`);
      const router = hostRewrite(install, false);
      expect(
        resultUrl(
          router?.output?.({ url: new URL(`${path}?guild=1#ice`, install) }),
        ).href,
      ).toBe(`${install.origin}${local}?guild=1#ice`);
      const other = old === "player" ? "/apps/gameday" : "/apps/player";
      expect(
        resultUrl(router?.output?.({ url: new URL(other, install) })).hostname,
      ).toBe(old === "player" ? "rally.sharpen.here" : "stride.sharpen.here");
    }
    expect(
      loginReturnUrl("/apps?legacyInstall=1", "https://auth.sharpen.here"),
    ).toBe("https://home.sharpen.here/");
  });

  it("uses the local app host and port during development", () => {
    const local = new URL("http://sharpen.localhost:8787/apps/gameday?guild=1");
    const rewrite = hostRewrite(local, false);
    const out = resultUrl(rewrite?.output?.({ url: local }));
    expect(out.href).toBe("http://rally.sharpen.localhost:8787/?guild=1");
    expect(resultUrl(rewrite?.input?.({ url: out })).pathname).toBe(
      "/apps/gameday",
    );
  });

  it("sends sign-in and sign-out to auth from every subdomain and keeps a single-host preview local", () => {
    for (const role of HOST_ROLES) {
      const location = new URL(originOf(apex.origin, role));
      expect(signInHref("/apps?x=1", location)).toBe(
        "https://auth.sharpen.here/?next=%2Fapps%3Fx%3D1",
      );
      expect(signedOutHref(location)).toBe("https://auth.sharpen.here/");
    }
    const local = new URL("http://127.0.0.1:8787");
    expect(signInHref("/apps?x=1", local)).toBe("/signin?next=%2Fapps%3Fx%3D1");
    expect(signedOutHref(local)).toBe("/");
  });

  it("returns an installed app to its own sign-in without carrying private page details", () => {
    for (const app of ["player", "gameday"] as const) {
      const home = `/apps/${app}`;
      const hosted = originOf(apex.origin, app);
      for (const url of [
        new URL(hosted),
        new URL(`${home}/settings?guild=1`, hosted),
        new URL(`${home}?guild=1`, apex),
        new URL(`${home}?guild=1`, "http://127.0.0.1:8787"),
      ]) {
        expect(signedOutHref(url, true)).toBe(signInHref(home, url));
      }
    }
    const consoleUrl = new URL("/platform/accounts", apex);
    expect(signedOutHref(consoleUrl, true)).toBe(signedOutHref(consoleUrl));
  });
});

describe("legacy app links", () => {
  it("redirects a browser tab and gives an installed window its app's new address", () => {
    for (const [path, target, name] of [
      [
        `/apps/gameday/${GAME}?guild=1#top`,
        `https://rally.sharpen.here/${GAME}?guild=1#top`,
        "Rally",
      ],
      ["/apps/player", "https://stride.sharpen.here/", "Stride"],
      [
        "/apps/player/schedule",
        "https://stride.sharpen.here/apps/player/schedule",
        "Stride",
      ],
      ["/apps/sharpening", "https://grind.sharpen.here/", "Grind"],
    ] as const) {
      const href = new URL(path, apex).href;
      expect(legacyNotice(href, false, false)).toEqual({
        action: "redirect",
        target: new URL(target),
      });
      expect(legacyNotice(href, false, true)).toEqual({
        action: "notice",
        target: new URL(target),
        name,
      });
      expect(legacyNotice(href, true, false).action).toBe("none");
      expect(legacyNotice(href, true, true).action).toBe("none");
    }
  });

  it("leaves current links, unknown apps and single-host previews where they are", () => {
    for (const url of [
      "https://sharpen.here/apps",
      "https://sharpen.here/apps/unknown",
      "https://rally.sharpen.here/apps/gameday",
      "http://127.0.0.1:8787/apps/gameday",
    ])
      expect(legacyNotice(url, false, false).action, url).toBe("none");
  });
});
