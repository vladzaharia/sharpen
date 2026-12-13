import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { publicUrl } from "../src/hosts";
import { nativeDestination } from "../src/native-apps";
import certificates from "../src/native-certificates.json" with {
  type: "json",
};
import { CANONICAL_ORIGIN } from "../src/origin";
import { nativeUpdateHref } from "../web/hosts";
import { guildId } from "./helpers";

const android = "/.well-known/assetlinks.json";
const apple = "/.well-known/apple-app-site-association";
const order = [
  ["player", "stride", "Stride"],
  ["gameday", "rally", "Rally"],
] as const;

describe("verified app domains", () => {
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
      expect(rule.appIDs).toEqual([owner]);
      expect(rule.components).toContainEqual({ "/": "/native/callback" });
      expect(rule.components).toContainEqual({ "/": `/apps/${id}/*` });
      expect(rule.components).not.toContainEqual({ "/": "/*" });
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
      expect(new Set(Object.values(certificates)).size).toBe(3);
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
