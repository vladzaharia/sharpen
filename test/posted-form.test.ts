import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://auth.sharpen.here";
/** A post from another site, which every one of these routes refuses. */
const post = (path: string, headers: Record<string, string>) =>
  SELF.fetch(origin + path, {
    method: "POST",
    headers: {
      Origin: "https://elsewhere.example",
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: "csrf=wrong",
    redirect: "manual",
  });

const forms = [
  "/auth/logout",
  "/auth/link",
  "/auth/link/google",
  "/auth/link/apple",
];
const browsers: [string, Record<string, string>][] = [
  [
    "with fetch metadata",
    { "Sec-Fetch-Dest": "document", Accept: "text/html" },
  ],
  ["without fetch metadata", { Accept: "text/html,*/*;q=0.8" }],
];

describe("a refused form", () => {
  for (const [how, headers] of browsers)
    it.each(forms)(`answers %s ${how} with a page`, async (path) => {
      const response = await post(path, headers);
      expect(response.status).toBe(403);
      expect(response.headers.get("Content-Type")).toContain("text/html");
      expect(await response.text()).toContain("<h1");
    });

  it.each(forms)("answers a fetch of %s without a page", async (path) => {
    const fetches: Record<string, string>[] = [
      { Accept: "*/*" },
      { Accept: "text/html", "Sec-Fetch-Dest": "empty" },
    ];
    for (const headers of fetches) {
      const response = await post(path, headers);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("<h1");
    }
  });
});
