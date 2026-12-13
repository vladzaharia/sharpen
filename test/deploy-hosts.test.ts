import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts";
import { GUIDE_MEDIA } from "../src/guide-media.ts";
import {
  HOST_ROLES,
  LEGACY_APP_HOSTS,
  productionOrigins,
} from "../src/hosts.ts";

describe("deploy hosts", () => {
  it("routes only the Guide recordings through the media handler", () => {
    const media = config.worker.assets.runWorkerFirst.filter((path) =>
      path.startsWith("/sharpen-ui-media/"),
    );
    expect(media).toEqual(GUIDE_MEDIA);
  });

  it("lists every app address and its existing install origin, apex first", () => {
    const origins = productionOrigins();
    expect(config.worker.domains).toEqual(
      origins.map((origin) => new URL(origin).hostname),
    );
    expect(origins).toHaveLength(HOST_ROLES.length + LEGACY_APP_HOSTS.length);
    expect(origins[0]).toBe("https://sharpen.here");
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins.slice(1))
      expect(origin).toMatch(/^https:\/\/[a-z]+\.sharpen\.here$/);
  });
});
