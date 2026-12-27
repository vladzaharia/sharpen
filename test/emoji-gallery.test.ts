import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import { outbound } from "./setup";

// Transform the bundled image files during collection.
import "../src/emoji-gallery";

describe("public emoji gallery", () => {
  it("lists the set in use, one emoji for one name, while Discord refuses", async () => {
    outbound.mockImplementation(async () => new Response("", { status: 429 }));
    const page = await SELF.fetch("https://sharpen.example/emojis");
    expect(page.status).toBe(200);
    const policy = page.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toMatch(/style-src-elem 'sha256-/);
    expect(policy).toContain("frame-ancestors 'self' https://discord.com");
    expect(await page.text()).toMatch(/<h1[^>]*><span>Emojis<\/span><\/h1>/);
    const catalogue = await SELF.fetch("https://sharpen.example/api/emojis");
    expect(catalogue.status).toBe(200);
    const { emojis } = await catalogue.json<{
      emojis: { name: string; title: string; url: string; mention: string }[];
    }>();
    const names = emojis.map((emoji) => emoji.name);
    expect(new Set(names)).toEqual(
      new Set(
        Object.keys(registered.emojis).filter((name) => name !== "hone_plus"),
      ),
    );
    expect(new Set(names).size).toBe(names.length);
    // No name carries the code of its artwork, and no two look like one.
    expect(names.filter((name) => /_[a-f\d]{6}$/.test(name))).toEqual([]);
    // Each is called by words, and no two by the same ones.
    const titles = new Map(emojis.map((emoji) => [emoji.name, emoji.title]));
    expect([...titles.values()].filter((title) => /_/.test(title))).toEqual([]);
    expect(new Set(titles.values()).size).toBe(names.length);
    expect(titles.get("hollow_1_1_2")).toBe("1 1/2 hollow");
    expect(titles.get("ring_low")).toBe("Low ring");
    expect(titles.get("number_07")).toBe("#7");
    const { id, name } = registered.emojis.clock;
    expect(emojis.find((emoji) => emoji.name === "clock")).toEqual({
      name: "clock",
      title: "Time",
      url: "/emojis/files/sharpen_clock.png",
      mention: `<:${name}:${id}>`,
    });
    for (const { url } of [emojis[0], emojis.at(-1)] as { url: string }[]) {
      const png = await SELF.fetch(`https://sharpen.example${url}`);
      expect(png.headers.get("Content-Type")).toBe("image/png");
      expect([...new Uint8Array(await png.arrayBuffer()).slice(0, 8)]).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ]);
    }
    expect(outbound).not.toHaveBeenCalled();
  });
  it("answers only for a listed emoji", async () => {
    const hidden = registered.emojis.hone_plus;
    for (const path of [
      // Hone+, by its file, its name at Discord and its id there.
      "/emojis/files/sharpen_hone_plus.png",
      "/emojis/files/hone_plus.png",
      `/emojis/files/${hidden.name}.png`,
      `/emojis/discord/${hidden.id}.png`,
      // The logo of a team.
      "/emojis/files/team_ice_owls.png",
      "/emojis/files/t0123456789_ice_owls.png",
      // An id nobody knows, and one of the set: the picture is ours, not Discord's.
      "/emojis/discord/100000000000000702.png",
      `/emojis/discord/${registered.emojis.clock.id}.png`,
      // Crooked names.
      "/emojis/files/nothing.png",
      "/emojis/files/sharpen_clock.svg",
      "/emojis/files/sharpen_clock.png.png",
      "/emojis/files/..%2Fsharpen_clock.png",
      "/emojis/files/",
    ])
      expect(
        (await SELF.fetch(`https://sharpen.example${path}`)).status,
        path,
      ).toBe(404);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("serves the icon and team policies without authentication", async () => {
    for (const path of ["/terms", "/privacy"]) {
      const response = await SELF.fetch(`https://sharpen.example${path}`, {
        method: "HEAD",
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toContain("text/html");
      expect(await response.text()).toBe("");
    }
    for (const path of ["/icon.svg", "/terms", "/privacy"])
      expect((await SELF.fetch(`https://sharpen.example${path}`)).status).toBe(
        200,
      );
    expect(outbound).not.toHaveBeenCalled();
  });

  it("keeps the Front Office link in the frame inside Discord", async () => {
    const links = async (query: string) => {
      const page = await SELF.fetch(`https://sharpen.here/emojis${query}`);
      return [...(await page.text()).matchAll(/<a\s[^>]*?href="([^"]*)"/g)].map(
        (match) => String(match[1]),
      );
    };
    const framed = await links("?frame_id=1");
    expect(framed).toContain("/dashboard");
    expect(framed.filter((href) => href.startsWith("/"))).toEqual(
      framed.filter((href) => href === "/dashboard" || href.startsWith("/#")),
    );
    const open = await links("");
    expect(open).not.toContain("/dashboard");
    // Everywhere else the bar and the menu say "Sign in", as on every other page.
    const signIn = open.filter((href) => href.includes("//auth."));
    expect(signIn).toHaveLength(
      framed.filter((href) => href === "/dashboard").length,
    );
    expect(open).toHaveLength(framed.length);
  });
});
