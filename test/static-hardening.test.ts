import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import headers from "../public/_headers?raw";
import { HOLLOW_CATALOG } from "../src/hollows";
import { outbound } from "./setup";

const origin = "https://sharpen.example";

/** The rules of `_headers`: each path pattern with the header lines under it. */
const rules = Object.fromEntries(
  headers
    .trim()
    .split(/\n\s*\n/)
    .map((block) => {
      const [path, ...lines] = block.split("\n");
      return [path, lines.map((line) => line.trim())];
    }),
);

describe("static file headers", () => {
  it("adds the security headers without changing the caching rules", () => {
    expect(rules["/*"]).toEqual([
      "X-Content-Type-Options: nosniff",
      "Strict-Transport-Security: max-age=31536000; includeSubDomains",
      "Referrer-Policy: no-referrer",
    ]);
    expect(rules["/*.svg"]).toEqual([
      "Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
    ]);
    for (const path of ["/fonts/*", "/assets/*"])
      expect(rules[path]).toEqual([
        "Cache-Control: public, max-age=31536000, immutable",
      ]);
  });
});

describe("hollow images", () => {
  const picture = () =>
    SELF.fetch(`${origin}/hollow-images/${HOLLOW_CATALOG[0]?.id}`);
  const upstream = (body: BodyInit, type: string, status = 200) =>
    outbound.mockImplementation(
      async () =>
        new Response(body, { status, headers: { "Content-Type": type } }),
    );

  it("answers a raster image with its own type", async () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
      upstream("picture", `${type}; charset=binary`);
      const response = await picture();
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe(type);
      expect(await response.text()).toBe("picture");
    }
  });

  it("answers anything else as not found", async () => {
    for (const [body, type, status] of [
      ["<p>", "text/html", 200],
      ["<svg/>", "image/svg+xml", 200],
      ["gone", "image/png", 500],
      [new Uint8Array(1024 * 1024 + 1), "image/png", 200],
    ] as const) {
      upstream(body, type, status);
      expect((await picture()).status).toBe(404);
    }
  });
});

describe("security.txt", () => {
  it("publishes the contact from the privacy page, with an expiry", async () => {
    const response = await SELF.fetch(`${origin}/.well-known/security.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(await response.text()).toBe(
      "Contact: mailto:support@sharpen.here\nExpires: 2027-12-01T00:00:00Z\n",
    );
  });
});
