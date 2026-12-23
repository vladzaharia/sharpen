import { expect, it } from "vitest";
import { artwork } from "../web/promotion/artwork";
import { qr } from "../web/promotion/graphics";
import { guide } from "../web/promotion/guide";
import { channels } from "../web/promotion/links";
import { pairedGuide } from "../web/promotion/paired";
import { words } from "./promotion-words";

const links = [
  { label: "Stride", platform: "iPhone", url: "https://example.test/player" },
  { label: "Rally", platform: "Android", url: "https://example.test/captain" },
] as const;
const kinds = ["poster", "game-day", "square", "story"] as const;

/** Each code with its label and the area a tap opens, on the sheet. */
function targets(svg: string) {
  return Array.from(
    svg.matchAll(
      /data-link-index="(\d)" data-link-box="([\d. -]+)">([\s\S]*?)<\/g>/g,
    ),
    ([, index, box = "", drawing = ""]) => {
      const [x = -1, y = -1, width = 0, height = 0] = box
        .split(" ")
        .map(Number);
      const code = drawing.match(
        /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/,
      );
      const [, left = -1, top = -1, side = 0, tall = 0] = (code ?? []).map(
        Number,
      );
      return { index, x, y, width, height, drawing, left, top, side, tall };
    },
  );
}

it("keeps every printable and share format self-contained with distinct link boxes in sheet coordinates", () => {
  for (const [kind, w, h] of [
    ["poster", 1020, 1320],
    ["game-day", 1020, 1320],
    ["square", 1080, 1080],
    ["story", 1080, 1920],
  ] as const) {
    const svg = artwork(kind, { app: "sharpen", team: "", links });
    expect(svg).toContain(`viewBox="0 0 ${w} ${h}"`);
    expect(svg).not.toMatch(
      /<use|<script|<image|<text|@font-face|https:\/\/|example\.test/,
    );
    const areas = targets(svg);
    expect(areas.map((area) => area.index)).toEqual(["0", "1"]);
    let edge = 0;
    for (const area of areas) {
      expect(area.x).toBeGreaterThan(edge);
      expect(area.y).toBeGreaterThan(0);
      expect(area.side).toBe(area.tall);
      expect(area.left).toBeGreaterThanOrEqual(area.x - 0.01);
      expect(area.top).toBeGreaterThanOrEqual(area.y - 0.01);
      edge = area.x + area.width;
      expect(area.left + area.side).toBeLessThanOrEqual(edge + 0.01);
      expect(area.top + area.side).toBeLessThan(area.y + area.height);
      expect(edge).toBeLessThan(w);
      expect(area.y + area.height).toBeLessThan(h);
    }
    expect(words(areas[0]?.drawing ?? "")).toEqual(["iPhone", "Stride"]);
    expect(words(areas[1]?.drawing ?? "")).toEqual(["Android", "Rally"]);
  }
});

it("only prints role-specific handouts, with the correct brand and task", () => {
  expect(() => artwork("card", { app: "sharpen", team: "", links })).toThrow(
    "audience",
  );
  const target = { label: "Web guide", url: "https://example.org/guide" };
  for (const [app, role, accent, task, other] of [
    ["player", "Stride for players", "#14d6ff", "Leave now.", "Rally"],
    [
      "gameday",
      "Rally for captains and alternates",
      "#ff5064",
      "Your goalie just texted.",
      "Stride",
    ],
  ] as const) {
    for (const items of [
      [target],
      [
        { ...target, label: "TestFlight" },
        { ...target, label: "Android download" },
      ],
    ]) {
      const svg = artwork("card", { app, team: "KHL LTP", links: items });
      expect(svg).toContain('viewBox="0 0 1050 600"');
      expect(svg).toContain(accent);
      const copy = words(svg);
      expect(copy).toEqual(expect.arrayContaining([role, task, "KHL LTP"]));
      expect(copy.join(" ")).not.toContain(other);
      expect(targets(svg)).toHaveLength(items.length);
      for (const { label } of items) expect(copy).toContain(label);
    }
    for (const bad of [[], [target, target, target]])
      expect(() => artwork("card", { app, team: "", links: bad })).toThrow();
  }
});

it("keeps a single scan and its adjacent store label within one print target", () => {
  const link = {
    label: "Play closed test",
    platform: "Android",
    url: "https://example.test/invited",
  } as const;
  for (const kind of kinds) {
    const [area] = targets(
      artwork(kind, { app: "player", team: "W".repeat(40), links: [link] }),
    );
    expect(words(area?.drawing ?? "")).toEqual(["Android", "Play closed test"]);
    expect(area?.side).toBeGreaterThan(200);
  }
});

it("keeps a playing captain’s own trip and team roster together with the right app actions", () => {
  const copy = words(
    guide("", channels(null, "generic", "both"), "generic").svg,
  );
  expect(copy).toContain("Game day on your phone");
  const split = copy.indexOf("Rally");
  expect(split).toBeGreaterThan(copy.indexOf("Stride"));
  expect(copy.slice(0, split)).toEqual(
    expect.arrayContaining([
      "Players",
      "Tap Follow trip",
      "Set travel times in Trip.",
      "Check your gear and jersey.",
    ]),
  );
  expect(copy.slice(split)).toEqual(
    expect.arrayContaining([
      "Captains and alternates",
      "Tap Follow team",
      "Check the roster. Ask a sub.",
      "Mark arrivals in Roll call.",
      "“In” is a reply. “Here” means someone marked your arrival.",
    ]),
  );
  expect(copy.slice(0, split)).not.toContain("Tap Follow team");
  expect(copy.slice(split)).not.toContain("Tap Follow trip");
});

it("keeps game-day guide scans and tap targets in the same order when only one app has both links", () => {
  const defaults = channels(null, "generic", "both");
  const general = guide("", defaults, "generic").svg;
  expect(general).toContain("Scan a code to open the guide");
  expect(general).not.toMatch(
    /TestFlight|Google Play|invited Google account|test your game day/i,
  );
  for (const app of ["player", "gameday"] as const) {
    const downloads = {
      ...defaults,
      [app]: [
        {
          label: "TestFlight",
          platform: "iPhone",
          url: "https://example.test/flight",
        },
        {
          label: "Play closed test",
          platform: "Android",
          url: "https://example.test/beta",
        },
      ],
    };
    const { links: chosen, svg } = guide("Ice & Co", downloads, "closed");
    expect(chosen).toEqual([...downloads.player, ...downloads.gameday]);
    expect(svg).toContain("Ice &amp; Co");
    expect(svg).toContain("invited Google account");
    expect(svg).toContain("install TestFlight");
    expect(svg).not.toContain("example.test");
    const codes = targets(svg).map(({ drawing }) => words(drawing));
    chosen.forEach((link, i) => {
      expect(codes[i]).toContain(link.label);
      if ("platform" in link) expect(codes[i]).toContain(link.platform);
    });
    expect(
      [...svg.matchAll(/data-link-index="(\d)"/g)].map((m) => m[1]),
    ).toEqual(["0", "1", "2"]);
    for (const color of ["#14d6ff", "#ff5064", "#c9fa3d"])
      expect(svg).toContain(color);
  }
});

it("matches setup advice to the phone selected for the download codes", () => {
  for (const [platform, label, advice, other] of [
    [
      "iPhone",
      "App Store",
      "Allow Live Activities",
      "notifications on Android",
    ],
    ["Android", "Google Play", "Allow notifications", "Live Activities"],
  ] as const) {
    const links = [{ platform, label, url: "https://example.test/app" }];
    const { svg } = guide("", { player: links, gameday: links }, "stores");
    expect(svg).toContain(advice);
    expect(svg).not.toContain(other);
  }
});

it("only asks invited testers to report their build, including iPhone-only packs", () => {
  const links = [
    {
      label: "TestFlight",
      platform: "iPhone",
      url: "https://example.test/flight",
    },
  ] as const;
  const phones = { player: [...links], gameday: [...links] };
  const current = guide("", phones, "available").svg;
  expect(current).toContain("install TestFlight");
  expect(current).not.toMatch(/Test your game day|app, build|invited Google/);
  for (const edition of ["internal", "closed"] as const) {
    const invited = guide("", phones, edition).svg;
    expect(invited).toContain("app, build and phone model");
    expect(invited).not.toMatch(/invited Google|Unpin/);
  }
});

it("uses the requested product and channel without inventing any other availability", () => {
  for (const [app, fact] of [
    ["player", "Stride lists your bag"],
    ["gameday", "Captains and alternates: Rally shows"],
  ] as const) {
    const copy = words(
      artwork("game-day", {
        app,
        team: "Ice Club",
        links: [{ label: "Web guide", url: "https://example.test/guide" }],
      }),
    ).join(" ");
    expect(copy).toContain(fact);
    expect(copy).toContain("Ice Club");
    expect(copy).toContain("Web guide");
    expect(copy).not.toMatch(/Google Play|App Store|TestFlight|iPhone|Android/);
  }
});

it("pairs the player's trip with the captain's team across print and social formats", () => {
  for (const kind of kinds) {
    const copy = words(
      artwork(kind, { app: "sharpen", team: "North Shore", links }),
    ).join(" ");
    expect(copy).toContain("Stride for your trip.");
    expect(copy).toContain("Rally for your team.");
  }
});

it("treats server and channel names as XML text, even in downloaded files", () => {
  const svg = artwork("card", {
    app: "player",
    team: 'A & B\u0001\ud800</text><script>"x"</script>',
    links: [
      { label: '<image href="x"/>', url: "https://example.test/?a=1&b=2" },
    ],
  });
  expect(words(svg).join(" ")).toContain("A & B</text>");
  expect(svg).toContain("&lt;image href=&quot;x&quot;/&gt;");
  expect(svg).not.toMatch(/<script|<image href="x"|\ud800/);
  expect(svg).not.toContain("\u0001");
});

it("prints full-length and international names without losing text", () => {
  for (const team of [
    "W".repeat(40),
    "Club de hockey des Étoiles de Québec",
    "北のアイスホッケークラブ札幌チーム".repeat(2),
  ])
    for (const kind of kinds)
      expect(
        words(artwork(kind, { app: "sharpen", team, links })).join(""),
      ).toContain(team);
});

it("shows a playing captain both views of the same example and links to the exact steps", () => {
  const original = channels(null, "generic", "both");
  const { svg, links: chosen } = pairedGuide("Ice & Co", original);
  expect(chosen.map(({ label }) => label)).toEqual(["Stride", "Rally"]);
  expect(chosen.map(({ url }) => url)).toEqual([
    `${original.player[0]?.url}#follow-trip`,
    `${original.gameday[0]?.url}#follow-team`,
  ]);
  expect(words(svg)).toEqual(
    expect.arrayContaining([
      "Ice & Co",
      "Tap Follow trip",
      "Tap Follow team",
      "One game, puck drop 9:30",
      "Follow your drive home.",
      "Sign in with Discord and open the same game in both apps.",
    ]),
  );
  expect(svg).not.toMatch(
    /TestFlight|App Store|Google Play|invited Google account/,
  );
});

it("keeps each caption, QR and PDF target together when paired guides have different download options", () => {
  for (const player of [true, false])
    for (const gameday of [true, false]) {
      const defaults = channels(null, "generic", "both");
      const both = (app: string) =>
        [
          {
            platform: "iPhone",
            label: "TestFlight",
            url: `https://example.test/${app}/ios`,
          },
          {
            platform: "Android",
            label: "Play closed test",
            url: `https://example.test/${app}/android`,
          },
        ] as const;
      const input = {
        player: player ? [...both("player")] : defaults.player,
        gameday: gameday ? [...both("gameday")] : defaults.gameday,
      };
      const { svg, links: chosen } = pairedGuide("", input);
      const areas = targets(svg);
      expect(areas.length).toBe(input.player.length + input.gameday.length);
      expect(chosen).toHaveLength(areas.length);
      let end = 0;
      chosen.forEach((link, index) => {
        const area = areas[index];
        if (!area) throw new Error("A code is missing.");
        expect(area.index).toBe(String(index));
        expect(area.x).toBeGreaterThan(end);
        end = area.x + area.width;
        if (index < input.player.length) expect(end).toBeLessThanOrEqual(510);
        else expect(area.x).toBeGreaterThan(510);
        expect(end).toBeLessThan(1020);
        expect(area.y + area.height).toBeLessThan(1320);
        expect(area.side).toBeGreaterThan(150);
        expect(area.drawing).toContain(
          qr(link.url, area.left, area.top, area.side),
        );
        const copy = words(area.drawing);
        expect(copy[0]).toBe(link.label);
        if (link.channel) expect(copy[1]).toContain(link.channel);
      });
      if (player || gameday) {
        expect(svg).toContain("install TestFlight");
        expect(svg).toContain("invited Google account");
      }
    }
});
