import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import robots from "../public/robots.txt?raw";
import sitemap from "../public/sitemap.xml?raw";

// Static assets are served from public/, so a file there is a served file.
const files = import.meta.glob(
  [
    "../public/favicon.ico",
    "../public/apple-touch-icon.png",
    "../public/brand/favicon-32.png",
    "../public/app-icons/launcher/32.png",
    "../public/app-icons/launcher/180.png",
    "../public/app-icons/launcher/favicon.ico",
    "../public/app-icons/player/180.png",
  ] as unknown as string,
  { eager: true, query: "?inline", import: "default" },
) as Record<string, string>;

const bytesOf = (path: string) => {
  const uri = files[path];
  expect(uri, `missing ${path}`).toBeDefined();
  return Uint8Array.from(atob(uri?.split(",")[1] ?? ""), (c) =>
    c.charCodeAt(0),
  );
};

describe("site files", () => {
  it("favicon.ico is an ICO holding the 32 px favicon drawing", () => {
    const ico = bytesOf("../public/favicon.ico");
    expect(ico).toEqual(bytesOf("../public/app-icons/launcher/favicon.ico"));
    expect(bytesOf("../public/brand/favicon-32.png")).toEqual(
      bytesOf("../public/app-icons/launcher/32.png"),
    );
    const view = new DataView(ico.buffer);
    expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0, 1]);
    expect(view.getUint16(4, true)).toBe(1);
    expect([ico[6], ico[7]]).toEqual([32, 32]);
    const size = view.getUint32(14, true);
    const offset = view.getUint32(18, true);
    expect(ico.slice(offset, offset + size)).toEqual(
      bytesOf("../public/brand/favicon-32.png"),
    );
  });

  it("the parent brand has its own 180 px touch icon", () => {
    const root = bytesOf("../public/apple-touch-icon.png");
    expect(root).toEqual(bytesOf("../public/app-icons/launcher/180.png"));
    const header = new DataView(root.buffer);
    expect([header.getUint32(16), header.getUint32(20)]).toEqual([180, 180]);
    expect(root).not.toEqual(bytesOf("../public/app-icons/player/180.png"));
  });

  it("sitemap.xml lists the public pages only, and each answers", async () => {
    const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (match) => match[1],
    );
    expect(urls).toEqual([
      "https://sharpen.here/",
      "https://sharpen.here/terms",
      "https://sharpen.here/privacy",
    ]);
    for (const url of urls) {
      const response = await SELF.fetch(
        `https://sharpen.example${new URL(url ?? "").pathname}`,
      );
      expect(response.status).toBe(200);
    }
  });

  it("robots.txt allows the site and names the sitemap", () => {
    expect(robots).toContain("Sitemap: https://sharpen.here/sitemap.xml");
    expect(robots).not.toContain("Disallow");
  });
});
