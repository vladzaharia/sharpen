import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { afterPost, leavesHost } from "../src/accounts/moving";
import { expectMoved, moveOf } from "./moved";
import { signedIn } from "./session";

const page = "https://auth.sharpen.here/auth/email/add";
const redirect = (to: string, status = 303) =>
  new Response(null, {
    status,
    headers: {
      Location: to,
      "Set-Cookie": "a=1; Path=/",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "form-action 'self'",
    },
  });
const answer = (response: Response, method = "POST") =>
  afterPost(
    new Request(page, { method }),
    response,
    new Response(null, response),
  );

// The text size's and the sign-in stage's own scripts by their addresses, and nothing written into the page.
const OWN = [
  '<script src="/text-size.js"></script>',
  '<script defer src="/entry/sign-in.js"></script>',
];
const scripts = (html: string) =>
  html.match(/<script[\s\S]*?<\/script>|<script/gi);

describe("a posted form and the redirect that answers it", () => {
  it("leaves the host through a page that keeps every cookie", async () => {
    const moved = answer(
      redirect("https://stride.sharpen.here/profile?a=1&b=2"),
    );
    expect(expectMoved(moved)).toBe(
      "https://stride.sharpen.here/profile?a=1&b=2",
    );
    expect(moved.headers.getSetCookie()).toEqual(["a=1; Path=/"]);
    const html = await moved.text();
    expect(html).toContain(
      'href="https://stride.sharpen.here/profile?a=1&#38;b=2"',
    );
    expect(scripts(html)).toEqual(OWN);
  });
  it("does so for a marked step on the same host", () => {
    expect(
      expectMoved(answer(leavesHost(redirect("/auth/finish?sheet=x")))),
    ).toBe("/auth/finish?sheet=x");
  });
  it("leaves every other answer as it is", () => {
    const same = answer(redirect("/signin"));
    expect([same.status, same.headers.get("Location")]).toEqual([
      303,
      "/signin",
    ]);
    const visited = answer(
      leavesHost(redirect("https://discord.com/x")),
      "GET",
    );
    expect([visited.status, moveOf(visited)]).toEqual([303, ""]);
    // A 308 repeats the post itself, as an old host's address needs.
    expect(
      answer(redirect("https://auth.sharpen.here.example/", 308)).status,
    ).toBe(308);
  });
  it("prints an address without letting it out of its attribute", async () => {
    const html = await answer(
      redirect("https://discord.com/x?state=\"'><script>alert(1)</script>"),
    ).text();
    expect(scripts(html)).toEqual(OWN);
    expect(html).not.toContain("alert(1)</script>");
    expect(html).not.toContain("x?state=\"'>");
  });
});

describe("signing out with a posted form", () => {
  const out = async (host: string) => {
    const origin = `https://${host}.sharpen.here`;
    const person = await signedIn({ id: "100000000000000001" }, { origin });
    return SELF.fetch(`${origin}/auth/logout`, {
      method: "POST",
      redirect: "manual",
      headers: {
        Cookie: person.cookie,
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ csrf: person.csrf }),
    });
  };

  // Signed out, the root of these two hosts is on the sign-in host.
  it.each(["home", "go"])("leaves from %s through a page", async (host) => {
    const response = await out(host);
    expect(expectMoved(response)).toBe(`https://${host}.sharpen.here/`);
    expect(response.headers.getSetCookie().join(";")).toContain("Max-Age=0");
  });

  it("stays on the sign-in host with a redirect", async () => {
    const response = await out("auth");
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/");
  });
});

describe("saving a theme on the way to an app", () => {
  const url =
    "https://auth.sharpen.here/signin?next=https%3A%2F%2Fstride.sharpen.here%2F";
  const save = (headers: Record<string, string>) =>
    SELF.fetch(url, {
      method: "POST",
      headers: {
        Origin: "https://auth.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: "theme=pride",
      redirect: "manual",
    });

  it("answers a posted form with a page that keeps the theme", async () => {
    const response = await save({ "Sec-Fetch-Dest": "document" });
    // No fragment: from this very address it would load nothing.
    expect(expectMoved(response)).not.toContain("#");
    expect(response.headers.get("Refresh")).not.toContain("#");
    expect(response.headers.get("Set-Cookie")).toContain("sharpen_theme=pride");
  });
  it("answers the script's post with a redirect", async () => {
    const response = await save({ "Sec-Fetch-Dest": "empty" });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${url}#theme-open`);
  });
});
