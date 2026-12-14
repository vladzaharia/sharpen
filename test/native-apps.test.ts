import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { nativeUpdateHref } from "../src/core/native-client";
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
