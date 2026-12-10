import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import four from "../assets/brand/four-reverse.svg?raw";
import icon from "../assets/icon.svg?raw";
import labelIcon from "../src/label-icon.json";
import { qrSvg } from "../src/labels";
import bot from "../web/bot.html?raw";
import emojis from "../web/emojis.html?raw";
import privacy from "../web/privacy.html?raw";
import terms from "../web/terms.html?raw";

describe("brand mark", () => {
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
    expect(await response.text()).toBe(icon);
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
