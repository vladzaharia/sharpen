import { describe, expect, it } from "vitest";
import { APP_ACCENT, APP_INK, APP_SNOW } from "../src/core/app-names";
import { contrast } from "../src/core/theme";
import digits from "../src/label-digits.json";
import { labelSvg, qrSvg } from "../src/labels";
import type { Profile } from "../src/profiles";
import { signInPage } from "../src/web-routes";

const code = "0123456789AB";
function skater(number: string, color = "#E6D3C3"): Profile {
  return {
    discord_id: "100000000000000004",
    discord_name: "sam",
    name: "Sam & Pat",
    person: {
      id: "p1",
      name: "Sam & Pat",
      number,
      team_id: "t1",
      team_override: "",
    },
    registered_at: 1,
    preferred_hollow: null,
    current_hollow: null,
    team: {
      id: "t1",
      name: "Ice Owls",
      role_ids: [],
      logo_emoji_id: "100000000000000005",
      logo_emoji_name: "owls",
      label_color: color,
    },
    team_name: "Ice Owls",
    codes: [{ code, id: "left", label: "Left skate", created_at: 1 }],
    reservations: [],
    history: [],
    used_hollows: [],
  };
}

describe("Skate labels", () => {
  it("says who scans a sticker to somebody who is signed out", async () => {
    const page = await signInPage("/s/0123456789AA").text();
    expect(page).toContain("<title>Skate label · Sharpen</title>");
    expect(page).toContain("Sharpeners scan this sticker.");
    expect(await signInPage("/apps/sharpening").text()).not.toContain(
      "Sharpeners scan",
    );
  });

  it("prints the stored digits as accessible outlines without a font installation", () => {
    expect(new Set(digits.paths).size).toBe(10);
    for (const number of ["0", "00", "07", "12", "34", "56", "78", "99"]) {
      const svg = labelSvg(skater(number), code, "player");
      expect(svg).not.toMatch(/@font-face|data:font/);
      expect(svg).toContain("<title>Sam &amp; Pat skate label</title>");
      expect(svg).toContain(">Sam &amp; Pat</text>");
      expect(svg).toContain(`aria-label="Jersey ${number}"`);
      expect(svg).toContain(`<title>Jersey ${number}</title>`);
      expect(
        [...svg.matchAll(/<path [^>]* d="([^"]+)"/g)].map((match) => match[1]),
      ).toEqual(Array.from(number, (digit) => digits.paths[Number(digit)]));
    }
  });
  it("leaves an absent number blank and keeps nonnumeric profile text escaped", () => {
    const blank = labelSvg(skater(""), code, "player");
    expect(blank).not.toContain('aria-label="Jersey');
    expect(blank).toContain(">Sam &amp; Pat</text>");
    const old = labelSvg(skater("A<"), code, "player");
    expect(old).toContain(">A&lt;</text>");
    expect(old).not.toContain("undefined");
  });
  it("keeps readable team colours and lifts dark lettering only on dark paper", () => {
    const printable = labelSvg(skater("00"), code, "team");
    expect(printable).toContain('fill="#E6D3C3">Ice Owls</text>');
    expect(printable).toContain(`fill="${APP_SNOW}"`);
    const person = skater("00", "#112233");
    const dark = labelSvg(person, code, "team");
    const foreground = /fill="(#[a-fA-F0-9]{6})">Ice Owls/.exec(dark)?.[1];
    expect(contrast(APP_INK, foreground ?? APP_INK)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(person.team?.label_color).toBe("#112233");
    const light = labelSvg(
      person,
      code,
      "team",
      undefined,
      undefined,
      1.5,
      undefined,
      "light",
    );
    expect(light).toContain('fill="#000000">Ice Owls</text>');
    expect(light).not.toContain(APP_ACCENT);
  });
  it("keeps the QR finder squares solid, with the same contrast in compact and profile labels", () => {
    for (const theme of ["dark", "light"] as const) {
      const [paper, dots] =
        theme === "dark" ? [APP_INK, APP_ACCENT] : ["#ffffff", "#000000"];
      expect(contrast(paper, dots)).toBeGreaterThan(10);
      const qr = qrSvg(code, undefined, theme);
      expect(qr).toContain(`fill="${paper}"`);
      expect(qr).toContain(`fill="${dots}" shape-rendering="crispEdges"`);
      for (const variant of ["compact", "player", "team"] as const) {
        const label = labelSvg(
          skater("00"),
          code,
          variant,
          undefined,
          undefined,
          1.25,
          undefined,
          theme,
        );
        expect(label).toContain(qr.slice(qr.indexOf("<rect")));
        expect(label).toContain(`>${code}</text>`);
      }
    }
  });
});
