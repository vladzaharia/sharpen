import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signedIn } from "./session";

const APP = "https://stride.sharpen.here";
const AUTH = "https://auth.sharpen.here";
const markers = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((value) => value.startsWith("sharpen_marker="));
const SET =
  /^sharpen_marker=([A-Za-z0-9_-]{22}); Domain=sharpen\.here; Path=\/; Max-Age=34560000; Secure; SameSite=Lax$/;
const CLEARED = [
  "sharpen_marker=; Domain=sharpen.here; Path=/; Max-Age=0; Secure; SameSite=Lax",
  "sharpen_marker=; Path=/; Max-Age=0; Secure; SameSite=Lax",
];
const person = () => signedIn({ id: "100000000000000041" }, { origin: AUTH });
const ask = (cookie: string, path = "/api/session") =>
  SELF.fetch(`${APP}${path}`, {
    headers: { Cookie: cookie, "X-Sharpen-Marker": "1" },
  });

describe("the session marker", () => {
  it("is given to a signed-in page that asks, fresh each time and unlike the session", async () => {
    const { cookie, csrf, key } = await person();
    const [first, second] = [await ask(cookie), await ask(cookie)];
    const values = [first, second].map(
      (response) => SET.exec(markers(response)[0] ?? "")?.[1],
    );
    expect(values[0]).toBeTruthy();
    expect(values[1]).toBeTruthy();
    expect(values[0]).not.toBe(values[1]);
    for (const value of values)
      for (const secret of [cookie, csrf, key])
        expect(secret).not.toContain(value);
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("stays as it is while nobody asks, also when the session is renewed", async () => {
    const { cookie } = await person();
    const read = () =>
      SELF.fetch(`${APP}/api/session`, { headers: { Cookie: cookie } });
    expect(markers(await read())).toEqual([]);
    vi.setSystemTime(new Date("2030-01-02T12:00:01Z"));
    const renewed = await read();
    expect(renewed.headers.getSetCookie().join()).toContain("Max-Age=2592000");
    expect(markers(renewed)).toEqual([]);
  });

  it("is not given without a session, to an Activity or on a refusal", async () => {
    expect(markers(await ask(""))).toEqual([]);
    const activity = await signedIn(
      { id: "100000000000000041" },
      { audience: "activity" },
    );
    const framed = await SELF.fetch(`${APP}/api/session`, {
      headers: {
        Authorization: activity.authorization as string,
        "X-Sharpen-Marker": "1",
      },
    });
    expect(framed.status).toBe(200);
    expect(markers(framed)).toEqual([]);
    const { cookie } = await person();
    const refused = await SELF.fetch(`${APP}/api/logout`, {
      method: "POST",
      headers: { Cookie: cookie, "X-Sharpen-Marker": "1" },
    });
    expect(refused.status).toBe(403);
    expect(markers(refused)).toEqual([]);
  });

  it.each([APP, AUTH])(
    "goes on every host when the person signs out at %s",
    async (origin) => {
      const { cookie, csrf } = await person();
      const response = await SELF.fetch(`${origin}/api/logout`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: "{}",
      });
      expect(response.status).toBe(200);
      expect(markers(response)).toEqual(CLEARED);
    },
  );

  it("does not change what the server answers, whatever it holds", async () => {
    const { cookie } = await person();
    const answers = await Promise.all(
      ["", "; sharpen_marker=x", "; sharpen_marker=a; sharpen_marker=b"].map(
        async (extra) => {
          const response = await SELF.fetch(`${APP}/api/session`, {
            headers: { Cookie: cookie + extra },
          });
          return [response.status, await response.text(), markers(response)];
        },
      ),
    );
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });
});
