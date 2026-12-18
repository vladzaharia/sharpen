import { expect, it } from "vitest";
import { artwork } from "../web/promotion/artwork";

const links = [
  { label: "Stride", platform: "iPhone", url: "https://example.test/player" },
  { label: "Rally", platform: "Android", url: "https://example.test/captain" },
] as const;

it("keeps every printable and share format self-contained with distinct link boxes in sheet coordinates", () => {
  for (const [kind, w, h] of [
    ["poster", 1020, 1320],
    ["game-day", 1020, 1320],
    ["card", 1050, 600],
    ["square", 1080, 1080],
    ["story", 1080, 1920],
  ] as const) {
    const svg = artwork(kind, { app: "sharpen", team: "", links });
    expect(svg).toContain(`viewBox="0 0 ${w} ${h}"`);
    expect(svg).not.toMatch(/<image|<use|href=|url\(|example\.test/);
    expect(svg).toContain("Stride · iPhone");
    expect(svg).toContain("Rally · Android");
    expect(svg).toContain("Captains &amp; alternates");
    const areas = [
      ...svg.matchAll(/data-link-index="(\d)" data-link-box="([\d ]+)"/g),
    ];
    expect(areas.map((match) => match[1])).toEqual(["0", "1"]);
    let edge = 0;
    for (const [, , box] of areas) {
      const [x = -1, y = -1, width = 0, height = 0] = (box ?? "")
        .split(" ")
        .map(Number);
      expect(x).toBeGreaterThan(edge);
      expect(y).toBeGreaterThan(0);
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(width);
      edge = x + width;
      expect(edge).toBeLessThan(w);
      expect(y + height).toBeLessThan(h);
    }
  }
});

it("uses the requested product, role and channel without inventing any other availability", () => {
  for (const [app, name, action] of [
    ["player", "Stride", "Pack your bag"],
    ["gameday", "Rally", "Take roll call"],
  ] as const) {
    const svg = artwork("game-day", {
      app,
      team: "Ice Club",
      links: [{ label: "Web guide", url: "https://example.test/guide" }],
    });
    expect(svg).toContain(`>${name}</text>`);
    expect(svg).toContain(action);
    const card = artwork("card", {
      app,
      team: "Ice Club",
      links: [{ label: "TestFlight", url: "https://example.test/test" }],
    });
    expect(card).toContain(
      app === "player" ? "Players" : "Captains &amp; alternates",
    );
    expect(card).toContain("Ice Club");
    expect(svg).toContain("Ice Club");
    expect(svg).toContain("Web guide");
    expect(svg.match(/data-link-box=/g)).toHaveLength(1);
    expect(svg).not.toMatch(/Google Play|App Store|TestFlight|iPhone|Android/);
  }
});

it("treats club and channel names as XML text, even in downloaded files", () => {
  const svg = artwork("card", {
    app: "player",
    team: 'A & B\u0001\ud800</text><script>"x"</script>',
    links: [
      { label: '<image href="x"/>', url: "https://example.test/?a=1&b=2" },
    ],
  });
  expect(svg.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")).toContain(
    "A &amp; B&lt;/text&gt;",
  );
  expect(svg).toContain("&lt;image href=&quot;x&quot;/&gt;");
  expect(svg).not.toMatch(/<script|<image|\ud800/);
  expect(svg).not.toContain("\u0001");
});

it("wraps a full-length code and international club names without losing text", () => {
  for (const team of [
    "W".repeat(40),
    "Club de hockey des Étoiles de Québec",
    "北のアイスホッケークラブ札幌チーム".repeat(2),
    `${"Z".repeat(19)}e\u0301${"A".repeat(18)}`,
  ]) {
    const svg = artwork("poster", { app: "sharpen", team, links });
    const lines = [
      ...svg.matchAll(/<text [^>]*text-anchor="end"[^>]*>([^<]*)<\/text>/g),
    ].map((match) => match[1]);
    expect(lines).toHaveLength(2);
    expect(lines.join("").replaceAll(" ", "")).toEqual(
      team.replaceAll(" ", ""),
    );
    expect(lines[1]).not.toMatch(/^\p{Mark}/u);
  }
});
