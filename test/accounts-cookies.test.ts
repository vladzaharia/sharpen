import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  cookieCopies,
  inexactNames,
  libraryCookies,
  onlyCookie,
} from "../src/accounts/cookies";
import { nonceOf } from "../src/accounts/email-routes";
import { readSession, renewedCookies } from "../src/accounts/session";
import { cookie, uniqueCookie } from "../src/auth";
import type { Env } from "../src/env";
import { signedIn } from "./session";

const origin = "https://sharpen.example";
const testEnv = env as Env;
const TOKEN = "__Secure-sharpen.session_token";

/** Every character JavaScript's trim() removes. */
const trimmed = Array.from({ length: 0x10000 }, (_, code) => code).filter(
  (code) => String.fromCharCode(code).trim() === "",
);
const ascii = [0x09, 0x20];
const others = trimmed.filter((code) => !ascii.includes(code));
const label = (code: number) =>
  `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
const around = (space: string, name: string) => [
  `${space}${name}`,
  `${name}${space}`,
  `${space}${name}${space}`,
];
/** The same characters as a Request carries them; a few are not allowed in a header at all. */
const carried = others.filter((code) => {
  try {
    const value = `a${String.fromCharCode(code)}=1; b=2`;
    return new Headers({ Cookie: value }).get("Cookie") === value;
  } catch {
    return false;
  }
});

it("covers the whole list of characters JavaScript trims", () => {
  expect(trimmed).toHaveLength(25);
  expect(carried.length).toBeGreaterThan(10);
});

describe.each(others.map((code) => [label(code), String.fromCharCode(code)]))(
  "a name with %s around it",
  (_, space) => {
    it("counts as a second copy of the name, wherever it stands", () => {
      for (const name of around(space, TOKEN))
        for (const header of [
          `${name}=other; ${TOKEN}=mine`,
          `${TOKEN}=mine; ${name}=other`,
          `${name}=other`,
        ]) {
          expect(cookieCopies(header, TOKEN).exact).toBe(false);
          expect(onlyCookie(header, TOKEN)).toBeUndefined();
          expect(libraryCookies(header)).toBe("");
          expect(inexactNames(header)).toEqual([name]);
        }
    });
  },
);

it("strips ASCII space and tab around a name and its value", () => {
  for (const code of ascii)
    for (const name of around(String.fromCharCode(code), TOKEN)) {
      const header = `a=1;${name}=\tmine ; b=2`;
      expect(onlyCookie(header, TOKEN)).toBe("mine");
      expect(inexactNames(header)).toEqual([]);
      expect(onlyCookie(`${header}; ${TOKEN}=other`, TOKEN)).toBeUndefined();
    }
});

it("compares names exactly and leaves other cookies alone", () => {
  const header = `x${TOKEN}=1; ${TOKEN}x=2; ${TOKEN}; theme\u00a0=dark`;
  expect(cookieCopies(header, TOKEN).values).toEqual([]);
  expect(inexactNames(header)).toEqual([]);
  expect(
    libraryCookies(`${TOKEN}=a=b; __Secure-sharpen.state=s; theme=dark`),
  ).toBe(`${TOKEN}=a=b; __Secure-sharpen.state=s`);
});

describe("a request", () => {
  let mine: string;
  let other: string;
  beforeEach(async () => {
    const token = async (id: string) =>
      (await signedIn({ id })).cookie
        .split("; ")
        .find((c) => c.startsWith(`${TOKEN}=`))
        ?.slice(TOKEN.length + 1) ?? "";
    mine = await token("100000000000000051");
    other = await token("100000000000000052");
  });

  it("with an inexact copy of the session cookie has no session, and the copies are cleared", async () => {
    for (const code of carried)
      for (const name of around(String.fromCharCode(code), TOKEN)) {
        const request = new Request(`${origin}/api/session`, {
          headers: { Cookie: `${name}=${other}; ${TOKEN}=${mine}` },
        });
        expect(await readSession(request, testEnv, false)).toBeNull();
        const headers = new Headers();
        renewedCookies(request, headers);
        const cleared = headers
          .getSetCookie()
          .filter((c) => /Max-Age=0/.test(c))
          .map((c) => c.slice(0, c.indexOf("=")));
        expect(cleared).toContain(TOKEN);
        expect(cleared).toContain(name);
      }
  });

  it("is refused by the site itself with an inexact copy, and served with the exact one", async () => {
    const get = (Cookie: string) =>
      SELF.fetch(`${origin}/api/session`, { headers: { Cookie } });
    expect((await get(`${TOKEN}=${mine}`)).status).toBe(200);
    expect(
      (await get(`${TOKEN}\u00a0=${other}; ${TOKEN}=${mine}`)).status,
    ).toBe(401);
  });

  it("reads each single-use cookie only when its name is exact and single", () => {
    const nonce = "n".repeat(43);
    const read = (name: string, Cookie: string) => {
      const request = new Request(origin, { headers: { Cookie } });
      return [cookie(request, name), uniqueCookie(request, name)];
    };
    for (const name of [
      "__Host-sharpen_link",
      "__Host-sharpen_native",
      "__Host-sharpen_login",
      "__Host-sharpen_handoff",
    ]) {
      expect(read(name, `${name}=a`)).toEqual(["a", "a"]);
      for (const code of carried)
        for (const odd of around(String.fromCharCode(code), name))
          expect(read(name, `${odd}=b; ${name}=a`)).toEqual([
            undefined,
            undefined,
          ]);
    }
    const proof = (Cookie: string) =>
      nonceOf(new Request(origin, { headers: { Cookie } }));
    expect(proof(`__Host-sharpen_email=${nonce}`)).toBe(nonce);
    expect(
      proof(`\u00a0__Host-sharpen_email=x; __Host-sharpen_email=${nonce}`),
    ).toBeUndefined();
  });
});
