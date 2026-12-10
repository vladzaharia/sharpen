import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import source from "../assets/brand/four-reverse.svg?raw";
import icon from "../assets/icon.svg?raw";
import index from "../index.html?raw";
import four from "../public/brand/four-reverse.svg?raw";
import labelIcon from "../src/label-icon.json";
import { qrSvg } from "../src/labels";
import { signInPage } from "../src/web-routes";
import bot from "../web/bot.html?raw";
import emojis from "../web/emojis.html?raw";
import privacy from "../web/privacy.html?raw";
import terms from "../web/terms.html?raw";

describe("brand mark", () => {
  it("the served mark is the source mark", () => {
    expect(four).toBe(source);
  });
  it("the three static pages set the theme colour and preload the fonts", () => {
    for (const html of [bot, privacy, terms]) {
      expect(html).toContain('content="#0f161c"');
      expect(html).toContain('href="/fonts/public-sans-latin.woff2"');
      expect(html).toContain('href="/fonts/big-shoulders-latin.woff2"');
    }
  });
  it("every static page links the favicon pair and draws the new mark", () => {
    for (const html of [bot, emojis, privacy, terms]) {
      expect(html).toContain('href="/brand/four-favicon-32.svg"');
      expect(html).toContain('href="/brand/favicon-32.png"');
      expect(html).not.toContain('src="/icon.svg"');
    }
  });
  it("the app icon is the reverse mark on a Rafters square", () => {
    expect(icon).toContain('fill="#0F161C"');
    for (const path of four.match(/ d="[^"]+"/g) ?? [])
      expect(icon).toContain(path);
  });
  it("serves the app icon", async () => {
    const response = await SELF.fetch("https://sharpen.example/icon.svg");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toBe(icon);
    const d = four.match(/ d="[^"]+"/g) ?? [];
    expect(d.length).toBeGreaterThan(0);
    for (const path of d) expect(body).toContain(path);
  });
  it("the sign-in shell and index link the favicons and preload the fonts", async () => {
    const shell = await signInPage().text();
    for (const html of [index, shell]) {
      expect(html).toContain('href="/brand/four-favicon-32.svg"');
      expect(html).toContain('href="/brand/favicon-32.png"');
      expect(html).toContain('content="#0f161c"');
      expect(html).toContain('href="/fonts/public-sans-latin.woff2"');
      expect(html).toContain('href="/fonts/big-shoulders-latin.woff2"');
    }
  });
  it("every /brand file the pages reference exists", async () => {
    const shell = await signInPage().text();
    const present = Object.keys(
      import.meta.glob("../public/brand/*", {
        eager: true,
        query: "?url",
        import: "default",
      }),
    ).map((key) => key.replace("../public", ""));
    const files = new Set<string>();
    for (const html of [index, shell, bot, emojis, privacy, terms])
      for (const m of html.matchAll(/(?<!web)\/brand\/[\w.-]+/g))
        files.add(m[0]);
    expect(files.size).toBeGreaterThan(0);
    for (const f of files) expect(present, f).toContain(f);
  });
  it("puts the new mark in the middle of every label code", () => {
    const old =
      "iVBORw0KGgoAAAANSUhEUgAAAIAAAACAEAYAAACTrr2IAAAAIGNIUk0AAHomAACAhAAA";
    expect(labelIcon.data.startsWith(old)).toBe(false);
    expect(labelIcon.light).not.toBe(labelIcon.data);
    expect(qrSvg("ABC", undefined, "dark")).toContain(labelIcon.data);
    expect(qrSvg("ABC", undefined, "light")).toContain(labelIcon.light);
  });
});
