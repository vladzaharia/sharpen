import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import icon from "../assets/icon.svg?raw";
import hone from "../assets/interface/hone.svg?raw";
import slotCut from "../assets/interface/slot-cut.svg?raw";
import slotLock from "../assets/interface/slot-lock.svg?raw";
import index from "../index.html?raw";
import authTab from "../public/app-icons/auth/favicon.svg?raw";
import authInk from "../public/app-icons/auth/ink.svg?raw";
import authSnow from "../public/app-icons/auth/snow.svg?raw";
import honeSwitch from "../public/app-icons/gameday/hone-mono.svg?raw";
import favicon from "../public/app-icons/launcher/favicon.svg?raw";
import ink from "../public/app-icons/launcher/ink.svg?raw";
import snow from "../public/app-icons/launcher/snow.svg?raw";
import { emblem } from "../src/accounts/art";
import {
  APP_ACCENT,
  APP_INK,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
  type AppId,
  appGround,
  appMarkPath,
  interfaceMarkPath,
} from "../src/core/app-names";
import { TEAL } from "../src/core/theme";
import { publicUrl } from "../src/hosts";
import labelIcon from "../src/label-icon.json";
import { qrSvg } from "../src/labels";
import { CANONICAL_ORIGIN } from "../src/origin";
import { SCENE_MARK } from "../src/scene-page";
import {
  accessError,
  errorPage,
  signedInPage,
  signInPage,
} from "../src/web-routes";
import bot from "../web/generated/bot.html?raw";
import emojis from "../web/generated/emojis.html?raw";
import gameSheet from "../web/generated/game-sheet.html?raw";
import privacy from "../web/generated/privacy.html?raw";
import rinkside from "../web/generated/rinkside.html?raw";
import terms from "../web/generated/terms.html?raw";

const GROUND = appGround("launcher");

describe("brand mark", () => {
  it("public pages draw the S with its blade in lime", async () => {
    const [body, blade] = [...slotCut.matchAll(/ d="([^"]+)"/g)].map(
      ([, d]) => d,
    );
    const site = await (await SELF.fetch("https://sharpen.example/")).text();
    const lockup = (html: string, start: string) =>
      html.slice(html.indexOf(start)).match(/<svg[\s\S]*?<\/svg>/)?.[0];
    const header = lockup(site, 'class="h-logo"');
    expect(header).toContain(`d="${body}" fill="currentColor"`);
    expect(header).toContain(
      `d="${blade}" fill="var(--mark-cut, var(--accent))"`,
    );
    expect(lockup(gameSheet, 'class="brandmark"')).toContain(
      `d="${blade}" fill="${APP_ACCENT}"`,
    );
    expect(rinkside).toContain(`d="${blade}" fill="${APP_ACCENT}"`);
    // The opening moves both parts, so the page may show one logo only.
    expect(site.match(/class="h-logo"/g)).toHaveLength(1);
    expect(site.match(/<path class="mark__blade"/g)).toHaveLength(2);
  });
  it("no public page or drawing still carries the four bars", async () => {
    const site = await (await SELF.fetch("https://sharpen.example/")).text();
    const served = import.meta.glob<string>("../public/**/*.svg", {
      eager: true,
      query: "?raw",
      import: "default",
    });
    const drawings = {
      ...served,
      site,
      bot,
      emojis,
      privacy,
      terms,
      rinkside,
    };
    // The third bar of the old mark, in none of the apps' own drawings.
    for (const [name, text] of Object.entries({ ...drawings, gameSheet }))
      expect(text.includes("M15 10.649A0.351"), name).toBe(false);
  });
  it("static pages use the shared theme and preload the current fonts", () => {
    for (const html of [bot, emojis, privacy, terms]) {
      expect(html).toContain(`content="${GROUND}"`);
      expect(html).toContain('href="/fonts/inter-latin.woff2"');
      expect(html).toContain('href="/fonts/archivo-latin.woff2"');
    }
  });
  it("public pages share Sharpen Home’s tab and touch icons", async () => {
    const site = await (await SELF.fetch("https://sharpen.example/")).text();
    for (const html of [site, bot, emojis, privacy, terms]) {
      for (const file of ["16.png", "32.png", "favicon.svg", "180.png"])
        expect(html).toContain(`href="/app-icons/launcher/${file}"`);
      expect(html.match(/rel="icon"/g)).toHaveLength(3);
      expect(html).not.toContain('rel="manifest"');
      expect(html).not.toContain('src="/icon.svg"');
    }
  });
  it("uses both Slot Cut paths inside the circular bot avatar", () => {
    expect(icon).toContain(`fill="${APP_INK}"`);
    expect(icon).toContain('viewBox="0 0 16 16"');
    expect(icon).toContain("translate(8 8) scale(0.75) translate(-8 -8)");
    const marks = slotCut.match(/<path [^>]*\/>/g) ?? [];
    expect(marks).toHaveLength(2);
    for (const path of marks) expect(icon).toContain(path);
    expect(icon.match(/<path /g)).toHaveLength(2);
  });
  it("serves the bot icon", async () => {
    const response = await SELF.fetch("https://sharpen.example/icon.svg");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toBe(icon);
    const d = slotCut.match(/ d="[^"]+"/g) ?? [];
    expect(d.length).toBeGreaterThan(0);
    for (const path of d) expect(body).toContain(path);
  });
  it("keeps Home and Auth distinct on the page, in tabs and on saved shortcuts", async () => {
    const auth = new URL(publicUrl("/signin", CANONICAL_ORIGIN)).origin;
    const account = signedInPage(
      { id: "1", name: "Alex", csrf: "test" },
      "https://sharpen.example",
    );
    for (const [app, html, installable] of [
      ["launcher", index],
      ["auth", await signInPage().text(), true],
      ["auth", await account.text(), true],
      ["auth", await accessError("expired", 401).text()],
      ["auth", await errorPage(auth).text()],
      [
        "auth",
        await accessError("missing", 404, undefined, undefined, auth).text(),
      ],
      ["launcher", await errorPage(CANONICAL_ORIGIN).text()],
      [
        "launcher",
        await accessError(
          "missing",
          404,
          undefined,
          undefined,
          CANONICAL_ORIGIN,
        ).text(),
      ],
    ] as const) {
      // A page that broke carries the one Sharpen mark on every host. The
      // sign-in stage draws its lock in the page; the older frame links it.
      const scene = html.includes('class="er"');
      expect(html).toContain(
        scene
          ? SCENE_MARK
          : html.includes('class="auth-stage"')
            ? '<svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">'
            : `src="${interfaceMarkPath(app, "snow")}"`,
      );
      expect(html).toContain(`href="/app-icons/${app}/favicon.svg"`);
      expect(html).toContain(`href="/app-icons/${app}/16.png"`);
      expect(html).toContain(`href="/app-icons/${app}/32.png"`);
      expect(html).toContain(
        `rel="apple-touch-icon" sizes="180x180" href="/app-icons/${app}/180.png"`,
      );
      expect(
        html.includes('Sharpen <span class="entry-auth">Auth</span>'),
      ).toBe(app === "auth" && !scene && !html.includes("auth-page"));
      if (app === "auth") {
        expect(html).toContain('data-app="auth"');
        if (!scene)
          expect(html).toContain(
            html.includes("auth-page")
              ? '<div class="auth-emblem" aria-hidden="true">'
              : '<image href="/app-icons/auth/snow.svg"',
          );
        expect(html.includes('rel="manifest"')).toBe(Boolean(installable));
      }
    }
  });
  it("the app shell uses its own theme and licensed faces", () => {
    expect(index).toContain(`content="${GROUND}"`);
    expect(index).toContain('<meta name="color-scheme" content="dark"');
    for (const font of ["inter", "archivo"]) {
      expect(index).toContain(`href="/fonts/${font}-latin.woff2"`);
    }
  });
  it("the sign-in shell preloads the fonts without scripts", async () => {
    const html = await signInPage().text();
    expect(html).toContain(`content="${GROUND}"`);
    expect(html).toContain('<meta name="color-scheme" content="dark"');
    for (const font of ["inter", "archivo"]) {
      expect(html).toContain(
        `rel="preload" href="/fonts/${font}-latin.woff2" as="font"`,
      );
    }
    expect(html.match(/<script[^>]*>/g)).toEqual([
      '<script defer src="/entry/sign-in.js">',
      '<script defer src="/entry/theme.js">',
    ]);
    expect(html).toContain(emblem({ app: "auth" }));
  });
  it("shares Sharpen's two accent colors only with Front Office", () => {
    expect(APP_MARK_ACCENTS.launcher.snow).toBe(APP_ACCENT);
    expect(APP_MARK_ACCENTS.launcher.ink).toBe("#638000");
    const { dashboard, ...others } = APP_MARK_ACCENTS;
    expect(dashboard).toEqual(others.launcher);
    const marks = Object.values(others);
    for (const variant of ["ink", "snow"] as const) {
      const accents = new Set(marks.map((mark) => mark[variant]));
      expect(accents.size).toBe(marks.length);
    }
  });
  it("uses the original Home and Auth drawings for both tab schemes", () => {
    for (const [app, drawing, light, dark, tab] of [
      ["launcher", slotCut, ink, snow, favicon],
      ["auth", slotLock, authInk, authSnow, authTab],
    ] as const) {
      const accent = APP_MARK_ACCENTS[app];
      expect(drawing).toContain('viewBox="0 0 16 16"');
      expect(drawing).toContain(`id="blade" fill="${accent.snow}"`);
      expect(dark).toBe(drawing);
      expect(light).toBe(
        drawing
          .replaceAll(APP_SNOW, APP_INK)
          .replaceAll(accent.snow, accent.ink),
      );
      const paths = drawing.match(/ d="[^"]+"/g);
      expect(paths).toHaveLength(2);
      expect(tab.match(/ d="[^"]+"/g)).toEqual(paths);
    }
  });
  it("keeps Hone's three blades in one ink on the lineup switch", () => {
    expect(hone).toContain('viewBox="0 0 16 16"');
    expect(hone).toContain(`id="blade" fill="${TEAL}"`);
    expect(hone.match(/<path /g)).toHaveLength(3);
    expect(honeSwitch).toBe(hone.replaceAll(TEAL, APP_SNOW));
    expect(honeSwitch.match(/fill="[^"]+"/g)).toEqual(
      Array(3).fill(`fill="${APP_SNOW}"`),
    );
  });
  it("recolours the four original product paths on ink and light app surfaces", () => {
    const assets = import.meta.glob<string>("../public/app-icons/*/*.svg", {
      eager: true,
      query: "?raw",
      import: "default",
    });
    const apps = Object.keys(APP_NAMES) as AppId[];
    for (const app of apps) {
      const original = assets[`../public${appMarkPath(app)}`];
      expect(original).toBeDefined();
      for (const variant of ["ink", "snow"] as const) {
        const accent = APP_MARK_ACCENTS[app][variant];
        const file = assets[`../public${interfaceMarkPath(app, variant)}`];
        expect(file).toBe(
          original
            ?.replaceAll("#169B88", accent)
            .replaceAll("#F2F5F4", variant === "ink" ? APP_INK : APP_SNOW),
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
    const site = await (await SELF.fetch("https://sharpen.example/")).text();
    for (const html of [index, shell, site, bot, emojis, privacy, terms])
      for (const m of html.matchAll(/(?<!web)\/brand\/[\w.-]+/g))
        files.add(m[0]);
    expect(files.size).toBeGreaterThan(0);
    for (const f of files) expect(present, f).toContain(f);
  });
  it("keeps the label mark in the middle of every code", () => {
    const old =
      "iVBORw0KGgoAAAANSUhEUgAAAIAAAACAEAYAAACTrr2IAAAAIGNIUk0AAHomAACAhAAA";
    expect(labelIcon.data.startsWith(old)).toBe(false);
    expect(labelIcon.light).not.toBe(labelIcon.data);
    expect(qrSvg("ABC", undefined, "dark")).toContain(labelIcon.data);
    expect(qrSvg("ABC", undefined, "light")).toContain(labelIcon.light);
  });
});
