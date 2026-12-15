import { SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { signedIn } from "./session";

const origin = "https://sharpen.example";
const tokenOnly = (cookie: string) =>
  cookie
    .split("; ")
    .find((c) => c.startsWith("__Secure-sharpen.session_token=")) ?? "";
const setTokens = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((c) => c.startsWith("__Secure-sharpen.session_token="));

it("a person's request after the update age renews the session cookie for 30 days, and one inside it does not", async () => {
  const s = await signedIn({ id: "100000000000000041", name: "Skater" });
  const headers = { Cookie: tokenOnly(s.cookie) };
  vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
  const early = await SELF.fetch(`${origin}/api/session`, { headers });
  expect(early.status).toBe(200);
  expect(setTokens(early)).toHaveLength(0);
  vi.setSystemTime(new Date("2030-01-02T12:00:01Z"));
  const due = await SELF.fetch(`${origin}/api/session`, { headers });
  expect(due.status).toBe(200);
  const [renewed] = setTokens(due);
  expect(renewed).toMatch(/Max-Age=2592000\b/);
});

it("an Activity session never renews or sets a cookie", async () => {
  const s = await signedIn(
    { id: "100000000000000041", name: "Skater" },
    { audience: "activity" },
  );
  vi.setSystemTime(new Date("2030-01-01T12:50:00Z"));
  const response = await SELF.fetch(`${origin}/api/session`, {
    headers: { Authorization: s.authorization as string },
  });
  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie()).toEqual([]);
});

it("a demo session never renews or sets a cookie", async () => {
  const s = await signedIn(
    { id: "100000000000000001", name: "Demo" },
    { audience: "review" },
  );
  vi.setSystemTime(new Date("2030-01-02T00:00:00Z"));
  const response = await SELF.fetch(`${origin}/api/session`, {
    headers: { Cookie: tokenOnly(s.cookie) },
  });
  expect(
    response.headers
      .getSetCookie()
      .filter((c) => c.startsWith("__Secure-sharpen.session_token=")),
  ).toEqual([]);
});
