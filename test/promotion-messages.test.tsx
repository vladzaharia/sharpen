import { describe, expect, it } from "vitest";
import { internalPath, publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import docs from "../web/generated/docs.json";
import { channels, destinations } from "../web/promotion/links";
import {
  type MessageOptions,
  messages,
  promotionTeam,
} from "../web/promotion/messages";

const generic: MessageOptions = {
  origin: CANONICAL_ORIGIN,
  team: "",
  hone: false,
  links: { player: [], gameday: [] },
};
const posts = (options: Partial<MessageOptions> = {}) =>
  Object.fromEntries(
    messages({ ...generic, ...options }).map((p) => [p.id, p.body]),
  );
const linksOf = (body: string) => body.match(/^https?:\/\/\S+$/gm) ?? [];

describe("Club posts to copy into Discord", () => {
  it("introduces each app before the original rollout and keeps the two roles distinct", () => {
    const all = messages(generic);
    const ids = all.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "player-intro",
      "captain-intro",
      "weekly-ice",
      "rally",
      "profile",
      "first-game",
      "replies",
      "lineup",
      "roll-call",
      "wrap-up",
      "results",
      "player-tips",
      "captain-tips",
      "find-ice",
      "available-to-sub",
      "short-bench",
      "stride-trip",
      "rally-trip",
      "stride-widget",
      "rally-widget",
      "club-intro",
      "invite",
    ]);
    for (const [audience, title] of [
      ["players", "Share Stride"],
      ["captains", "Share Rally"],
    ]) {
      expect(all.find((post) => post.audience === audience)?.title).toBe(title);
    }
    const copy = posts();
    expect(copy["player-intro"]).toContain("**In**, **Maybe** or **Out**");
    expect(copy["captain-intro"]).toContain("**Roll call**");
    expect(copy["captain-intro"]).toContain("30 minutes before puck drop");
    expect(copy["weekly-ice"]).toContain("book your spot with the rink");
    expect(copy["first-game"]).toContain("waitlist");
    expect(copy["club-intro"]).toContain("waitlist");
    expect(copy.lineup).toContain("If your team uses lineups");
    expect(copy["roll-call"]).toContain("goalie is under **Expected**");
    expect(copy["roll-call"]).toContain("**Mark here**");
    expect(copy["roll-call"]).toContain("Check their spot and eligibility");
    expect(copy["roll-call"]).toMatch(/Confirm roll call.*After puck drop/);
    expect(copy["short-bench"]).toMatch(/Find goalie.*No goalie.*Goalie out/);
    expect(copy["wrap-up"]).toContain("**Confirm attendance** if asked");
    expect(copy["rally-trip"]).toMatch(/already confirmed.*Team.*Wrap-up/);
    expect(copy["roll-call"]).toContain(
      "delay report leaves the player unmarked",
    );
    expect(copy["wrap-up"]).toContain("**Confirm attendance**");
    expect(copy["short-bench"]).toContain("30 minutes before puck drop");
    expect(copy["short-bench"]).toContain("**Start asking**");
    expect(copy["short-bench"]).toContain("**Find skater**");
    expect(copy["captain-tips"]).toContain("guest subs");
    expect(copy.invite).toContain("**Add to Discord**");
    expect(all.map((p) => p.body).join("\n")).not.toMatch(
      /KHL|LTP|both teams|@|#general|Hone|TestFlight|Google Play|App Store/,
    );
  });

  it("keeps the personal trip in Stride and team attendance in Rally", () => {
    const all = messages(generic);
    const containing = (text: string) =>
      all.filter((p) => p.body.includes(text)).map((p) => p.id);
    expect(containing("**Follow trip**")).toEqual(["stride-trip"]);
    expect(containing("**Follow team**")).toEqual(["rally-trip"]);
    expect(containing("older versions")).toEqual(["rally-trip"]);
    const copy = posts();
    expect(copy["stride-trip"]).toContain("**Rink details**");
    expect(copy["stride-trip"]).toContain(
      "doesn’t track your location or check you in",
    );
    expect(copy["rally-trip"]).toMatch(
      /goalie coverage.*Roll call[\s\S]*Mark here.*Wrap-up/,
    );
    expect(copy["rally-trip"]).toContain("Follow your own trip in Stride");
    expect(copy["rally-trip"]).not.toMatch(/when to leave|ride home/);
    expect(copy["stride-widget"]).toMatch(/Leave by.*Dressed by.*Rink details/);
    expect(copy["stride-widget"]).not.toContain("Roll call");
    expect(copy["rally-widget"]).toMatch(/As of.*Roll call.*In.*Here/);
    expect(copy["rally-widget"]).toContain("Stride widget for your own trip");
    for (const id of ["stride-widget", "rally-widget"])
      expect(linksOf(copy[id] ?? "")[0]).toBe(
        publicUrl("/docs/start/shortcuts#next-game", generic.origin),
      );
  });

  it("addresses the selected team once or works as a standalone post", () => {
    const team = "Ice Owls";
    const links = channels(null, "generic", "both");
    const named = posts({ team, links });
    for (const { id, body } of messages({ ...generic, links })) {
      expect(body.split("\n")[0], id).toMatch(/\?$/);
      const copy = body.replace(/^https?:\/\/\S+$/gm, "");
      expect(copy, id).not.toMatch(/ {2}|undefined|install|download|invited/i);
      expect(named[id]?.split(team), id).toHaveLength(2);
      expect(named[id], id).not.toContain(" a Ice Owls");
      expect(linksOf(named[id] ?? ""), id).toEqual(linksOf(body));
    }
  });

  it.each([destinations.internal, destinations.closed])(
    "gives %s instructions only to readers receiving that app’s invitation",
    (label) => {
      const player = [
        { label: destinations.testFlight, url: "https://example.org/join" },
      ];
      const gameday = [{ label, url: "https://example.org/test" }];
      const copy = posts({ links: { player, gameday } });
      for (const id of [
        "player-intro",
        "profile",
        "stride-trip",
        "stride-widget",
      ]) {
        expect(copy[id]).toContain("On iPhone, install TestFlight first.");
        expect(copy[id]).not.toContain("invited Google account");
      }
      for (const id of [
        "captain-intro",
        "rally",
        "rally-trip",
        "rally-widget",
      ]) {
        expect(copy[id]).toContain(
          "In Google Play, use the invited Google account.",
        );
        expect(copy[id]).not.toContain("TestFlight");
      }
      expect(copy["captain-intro"]?.includes("leave the internal test")).toBe(
        label === destinations.closed,
      );
      const invalid = [{ label, url: "https://example.org/\n@here" }];
      expect(
        posts({ links: { player: invalid, gameday } })["player-intro"],
      ).toBe(posts()["player-intro"]);
    },
  );

  it("resolves all default links to the correct branded or preview host and existing guide headings", () => {
    const pages: Record<string, string> = docs.pages;
    for (const origin of [generic.origin, "http://127.0.0.1:8080"]) {
      for (const post of messages({ ...generic, origin })) {
        const links = linksOf(post.body);
        expect(links.length, post.id).toBeGreaterThan(0);
        expect(new Set(links).size).toBe(links.length);
        for (const href of links) {
          const destination = new URL(href);
          expect(destination.search).toBe("");
          const path = internalPath(destination);
          expect(href).toBe(
            new URL(publicUrl(path + destination.hash, origin), origin).href,
          );
          if (path.startsWith("/docs/")) {
            expect(pages[path], href).toBeDefined();
            if (destination.hash)
              expect(pages[path], href).toContain(
                `id="${destination.hash.slice(1)}"`,
              );
          } else expect(path).toBe(`/apps/${post.app}`);
        }
      }
    }
  });

  it("keeps normal club names and rejects mentions, formatting, links, controls and overlong names", () => {
    const team = "St. John’s U18 – Étoiles & 友";
    expect(promotionTeam("  St. John’s   U１８ – Étoiles & 友 ")).toBe(team);
    expect(posts({ team }).profile).toContain(team);
    for (const input of [
      "@everyone",
      "x @here",
      "＜＠123＞",
      "<@&123>",
      "<#5>",
      "a\n# header",
      "a\u202Eb",
      "a\u200Bb",
      "a\u2029b",
      "a`b`",
      "a**bold**",
      "a||b||",
      "a[site](url)",
      "https://example.org",
      "example．org",
      "A".repeat(41),
    ]) {
      expect(promotionTeam(input)).toBe("");
      expect(posts({ team: input }).profile).toEqual(posts().profile);
    }
  });

  it("separates optional app destinations, the browser alternative and Hone", () => {
    const player = [{ label: "TestFlight", url: "https://example.com/stride" }];
    const gameday = [
      { label: "Play closed", url: "https://example.com/rally" },
      { label: "Web app", url: publicUrl("/apps/gameday", generic.origin) },
    ];
    const copy = posts({ links: { player, gameday }, hone: true });
    expect(copy.lineup).toContain("**Hone**");
    expect(copy.lineup).toContain("**Traditional**");
    expect(copy.profile).toContain("**TestFlight**");
    expect(copy["stride-trip"]).toContain("**TestFlight**");
    expect(copy["rally-trip"]).toContain("**Play closed**");
    expect(copy["rally-trip"]).not.toContain("**TestFlight**");
    expect(copy.rally).toContain("**Play closed**");
    expect(linksOf(copy.profile ?? "")).toEqual([
      "https://example.com/stride",
      publicUrl("/apps/player", generic.origin),
    ]);
    expect(linksOf(copy.rally ?? "")).toEqual(
      gameday.map((entry) => entry.url),
    );
    expect(copy["roll-call"]).toBe(posts()["roll-call"]);
    const bad = [
      { label: "@everyone", url: "https://example.net" },
      { label: "Android", url: "https://example.org/\n@here" },
    ];
    expect(posts({ links: { player: bad, gameday: [] } }).profile).toEqual(
      posts().profile,
    );
  });

  it.each([destinations.internal, destinations.closed])(
    "fits a standard post with %s, two long links and a 40-character name",
    (channel) => {
      const team = "𐐀".repeat(40);
      expect(promotionTeam(team)).toBe(team);
      const links = [destinations.testFlight, channel].map((label, n) => ({
        label,
        url: `https://example.com/${n}`.padEnd(640, "a"),
      }));
      const all = messages({
        ...generic,
        team,
        hone: true,
        links: { player: links, gameday: links },
      });
      for (const { body, id } of all) {
        expect(body.length, id).toBeLessThanOrEqual(2000);
        expect(body).toBe(body.trim());
        expect(body).not.toMatch(/\n{3,}/);
      }
      expect(
        linksOf(all.find((p) => p.id === "profile")?.body ?? ""),
      ).toHaveLength(3);
    },
  );
});
