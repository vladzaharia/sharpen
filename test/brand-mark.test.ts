import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import source from "../assets/brand/four-reverse.svg?raw";
import icon from "../assets/icon.svg?raw";
import index from "../index.html?raw";
import four from "../public/brand/four-reverse.svg?raw";
import {
  APP_ACCENT,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
  APP_THEME,
  type AppId,
  appMarkPath,
  interfaceMarkPath,
} from "../src/core/app-names";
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
  it("the app shell uses its own theme, favicons and licensed faces", () => {
    expect(index).toContain('href="/app-icons/launcher/favicon.svg"');
    expect(index).toContain('href="/app-icons/launcher/32.png"');
    expect(index).toContain(`content="${APP_THEME}"`);
    expect(index).toContain('<meta name="color-scheme" content="dark"');
    for (const font of ["inter", "archivo"]) {
      expect(index).toContain(`href="/fonts/${font}-latin.woff2"`);
    }
  });
  it("the sign-in shell links the favicons and preloads the fonts", async () => {
    const html = await signInPage().text();
    expect(html).toContain('href="/app-icons/launcher/favicon.svg"');
    expect(html).toContain('href="/app-icons/launcher/32.png"');
    expect(html).toContain(`content="${APP_THEME}"`);
    expect(html).toContain('<meta name="color-scheme" content="dark"');
    expect(html).toContain(`src="${interfaceMarkPath("launcher", "snow")}"`);
    for (const font of ["inter", "archivo"]) {
      expect(html).toContain(
        `rel="preload" href="/fonts/${font}-latin.woff2" as="font"`,
      );
    }
    expect(html).not.toContain("<script");
  });
  it("reserves the shared accent for Sharpen on both surfaces", () => {
    expect(APP_MARK_ACCENTS.launcher.snow).toBe(APP_ACCENT);
    expect(APP_MARK_ACCENTS.launcher.ink).toBe("#638000");
    const marks = Object.values(APP_MARK_ACCENTS);
    for (const variant of ["ink", "snow"] as const) {
      const accents = new Set(marks.map((mark) => mark[variant]));
      expect(accents.size).toBe(marks.length);
    }
  });
  it("recolours the original paths on ink and light app surfaces", () => {
    const assets = import.meta.glob<string>("../public/app-icons/*/*.svg", {
      eager: true,
      query: "?raw",
      import: "default",
    });
    const apps = Object.keys(APP_NAMES) as AppId[];
    for (const app of ["launcher", ...apps] as const) {
      const original =
        app === "launcher" ? four : assets[`../public${appMarkPath(app)}`];
      expect(original).toBeDefined();
      for (const variant of ["ink", "snow"] as const) {
        const accent = APP_MARK_ACCENTS[app][variant];
        const file = assets[`../public${interfaceMarkPath(app, variant)}`];
        expect(file).toBe(
          original
            ?.replaceAll("#169B88", accent)
            .replaceAll("#F2F5F4", variant === "ink" ? APP_THEME : APP_SNOW),
        );
        expect(file).toContain(`fill="${accent}"`);
      }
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
