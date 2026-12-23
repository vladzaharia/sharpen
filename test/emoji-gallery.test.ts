import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { outbound } from "./setup";

// Transform the bundled image files during collection. The first catalogue
// request still runs through the Worker and loads the remote list from the stub.
import "../src/emoji-gallery";

describe("public emoji gallery", () => {
  it("combines local assets with live application emojis and preserves animated downloads", async () => {
    const id = "100000000000000700";
    outbound.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/applications/100000000000000001/emojis"))
        return Response.json({
          items: [
            { id, name: "skate_spin", animated: true },
            { id: "100000000000000702", name: "team_legacy", animated: true },
            {
              id: "100000000000000703",
              name: "t0123456789_rivals_abcd",
              animated: false,
            },
            { id: "invalid", name: "rejected" },
            { id: "100000000000000701", name: "sharpen", animated: false },
            // The newer artwork of the same file lists in its place.
            {
              id: "100000000000000704",
              name: "sharpen_clock_0a1b2c",
              animated: false,
            },
            { id: "100000000000000705", name: "sharpen_clock" },
            { id: "100000000000000706", name: "sharpen_hone_plus_0a1b2c" },
          ],
        });
      if (url.startsWith(`https://cdn.discordapp.com/emojis/${id}.gif`)) {
        expect(init?.headers).toBeUndefined();
        return new Response("GIF89a", {
          headers: { "Content-Type": "image/gif" },
        });
      }
      throw new Error("Unexpected network request");
    });
    const page = await SELF.fetch("https://sharpen.example/emojis");
    expect(page.status).toBe(200);
    const policy = page.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toMatch(/style-src-elem 'sha256-/);
    expect(policy).toContain("frame-ancestors 'self' https://discord.com");
    expect(await page.text()).toMatch(/<h1[^>]*><span>Emojis<\/span><\/h1>/);
    const catalogue = await SELF.fetch("https://sharpen.example/api/emojis");
    expect(catalogue.status).toBe(200);
    const { emojis } = await catalogue.json<{
      emojis: { name: string; id?: string; animated: boolean; url: string }[];
    }>();
    expect(emojis.filter((emoji) => emoji.name === "sharpen")).toEqual([
      {
        name: "sharpen",
        id: "100000000000000701",
        animated: false,
        url: "/emojis/files/sharpen.png",
      },
    ]);
    expect(
      emojis.filter((emoji) => emoji.name.startsWith("sharpen_clock")),
    ).toMatchObject([{ name: "sharpen_clock", id: "100000000000000704" }]);
    expect(emojis.find((emoji) => emoji.name === "skate_spin")).toMatchObject({
      animated: true,
      url: `/emojis/discord/${id}.gif`,
    });
    expect(emojis.some((emoji) => emoji.name === "rejected")).toBe(false);
    // Team logos are per server and never listed or served publicly.
    expect(
      emojis.filter((emoji) => /^(team_|t[a-f\d]{10}_)/.test(emoji.name)),
    ).toEqual([]);
    expect(emojis.filter((emoji) => emoji.name.includes("plus"))).toEqual([]);
    for (const path of [
      "/emojis/discord/100000000000000702.gif",
      "/emojis/discord/100000000000000703.png",
      "/emojis/discord/100000000000000706.png",
      "/emojis/files/sharpen_hone_plus.png",
    ])
      expect((await SELF.fetch(`https://sharpen.example${path}`)).status).toBe(
        404,
      );
    expect(emojis.some((emoji) => emoji.name === "hollow_1_2")).toBe(true);
    const png = await SELF.fetch(
      "https://sharpen.example/emojis/files/sharpen.png",
    );
    expect(png.headers.get("Content-Type")).toBe("image/png");
    expect([...new Uint8Array(await png.arrayBuffer()).slice(0, 8)]).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    const gif = await SELF.fetch(
      `https://sharpen.example/emojis/discord/${id}.gif`,
    );
    expect(gif.headers.get("Content-Type")).toBe("image/gif");
    expect(gif.headers.get("Content-Disposition")).toContain("skate_spin.gif");
    expect(new TextDecoder().decode(await gif.arrayBuffer())).toBe("GIF89a");
    expect(
      (await SELF.fetch(`https://sharpen.example/emojis/discord/${id}.png`))
        .status,
    ).toBe(404);
    expect(
      (
        await SELF.fetch(
          "https://sharpen.example/emojis/discord/100000000000000799.gif",
        )
      ).status,
    ).toBe(404);
    vi.advanceTimersByTime(61_000);
    outbound.mockRejectedValue(new Error("Discord unavailable"));
    const fallback = await (
      await SELF.fetch("https://sharpen.example/api/emojis")
    ).json<{ emojis: { name: string }[] }>();
    expect(fallback.emojis.some((emoji) => emoji.name === "sharpen")).toBe(
      true,
    );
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
    expect(open.filter((href) => href.startsWith("https://"))).toHaveLength(
      framed.filter(
        (href) => href === "/dashboard" || href.startsWith("https://"),
      ).length,
    );
  });
});
