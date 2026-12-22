import { describe, expect, it } from "vitest";
import { afterPost, leavesHost } from "../src/accounts/moving";
import { expectMoved, moveOf } from "./moved";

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
    expect(html).not.toContain("<script");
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
    expect(html).not.toContain("<script");
  });
});
