import { expect, it } from "vitest";
import { artwork } from "../web/promotion/artwork";
import { qr, text } from "../web/promotion/graphics";
import { guide } from "../web/promotion/guide";
import { channels } from "../web/promotion/links";
import { pairedGuide } from "../web/promotion/paired";

const links = [
  { label: "Stride", platform: "iPhone", url: "https://example.test/player" },
  { label: "Rally", platform: "Android", url: "https://example.test/captain" },
] as const;

it("keeps every printable and share format self-contained with distinct link boxes in sheet coordinates", () => {
  for (const [kind, w, h] of [
    ["poster", 1020, 1320],
    ["game-day", 1020, 1320],
    ["square", 1080, 1080],
    ["story", 1080, 1920],
  ] as const) {
    const svg = artwork(kind, { app: "sharpen", team: "", links });
    expect(svg).toContain(`viewBox="0 0 ${w} ${h}"`);
    expect(svg).not.toMatch(/<use|<script|https:\/\/|example\.test/);
    expect(svg.match(/<image /g)).toHaveLength(kind === "game-day" ? 2 : 1);
    expect(svg).toContain('href="data:image/webp;base64,');
    expect(svg).toContain('url("data:font/woff2;base64,');
    expect(svg).toContain("Stride · iPhone");
    expect(svg).toContain("Rally · Android");
    expect(svg).toContain("Captains &amp; alternates");
    const areas = [
      ...svg.matchAll(
        /data-link-index="(\d)" data-link-box="([\d ]+)">([\s\S]*?)<\/g>/g,
      ),
    ];
    expect(areas.map((match) => match[1])).toEqual(["0", "1"]);
    let edge = 0;
    for (const [, , box, drawing = ""] of areas) {
      const [x = -1, y = -1, width = 0, height = 0] = (box ?? "")
        .split(" ")
        .map(Number);
      expect(x).toBeGreaterThan(edge);
      expect(y).toBeGreaterThan(0);
      const code = drawing.match(
        /<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/,
      );
      expect(code).toBeTruthy();
      const [, left = -1, top = -1, side = 0, tall = 0] = (code ?? []).map(
        Number,
      );
      expect(side).toBeGreaterThan(0);
      expect(side).toEqual(tall);
      expect(left).toBeGreaterThanOrEqual(x);
      expect(top).toBeGreaterThanOrEqual(y);
      expect(left + side).toBeLessThanOrEqual(x + width);
      const labels = [...drawing.matchAll(/<text x="(\d+)" y="(\d+)"/g)];
      expect(labels.length).toBeGreaterThan(0);
      for (const [, cx, cy] of labels) {
        expect(Number(cx)).toBe(left + side / 2);
        expect(Number(cy)).toBeGreaterThan(top + side);
        expect(Number(cy)).toBeLessThan(y + height);
      }
      edge = x + width;
      expect(edge).toBeLessThan(w);
      expect(y + height).toBeLessThan(h);
    }
  }
});

it("only prints role-specific handouts, with the correct brand and task", () => {
  expect(() => artwork("card", { app: "sharpen", team: "", links })).toThrow(
    "audience",
  );
  const target = { label: "Web guide", url: "https://example.org/guide" };
  for (const [app, role, name, accent, task, other] of [
    ["player", "Players", "Stride", "#14d6ff", "When do I leave?", "Rally"],
    [
      "gameday",
      "Captains &amp; alternates",
      "Rally",
      "#ff5064",
      "Who’s in?",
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
      const svg = artwork("card", { app, team: "", links: items });
      expect(svg).toContain('viewBox="0 0 1050 600"');
      expect(svg).toContain(name);
      expect(svg).toContain(role);
      expect(svg).toContain(task);
      expect(svg).toContain(accent);
      expect(svg).not.toContain(other);
      expect(svg.match(/data-link-box=/g)).toHaveLength(items.length);
      for (const { label } of items) expect(svg).toContain(label);
      const custom = artwork("card", { app, team: "KHL LTP", links: items });
      expect(custom).toContain("KHL LTP");
      expect(custom).toContain(task);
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
  for (const kind of ["poster", "game-day", "square", "story"] as const) {
    const svg = artwork(kind, {
      app: "player",
      team: "W".repeat(40),
      links: [link],
    });
    const target = svg.match(
      /data-link-index="0" data-link-box="([\d ]+)">([\s\S]*?)<\/g>/,
    );
    const [x, y, width, height] = (target?.[1] ?? "").split(" ").map(Number);
    const drawing = target?.[2] ?? "";
    expect(drawing).toContain("Android");
    expect(drawing).toContain("Play closed test");
    const code = drawing.match(/<rect x="(\d+)" y="(\d+)" width="(\d+)"/);
    const [, left, top, side] = (code ?? []).map(Number);
    expect(left).toBe(x);
    expect(top).toBe(y);
    expect(side).toBe(height);
    expect(side).toBeGreaterThan(250);
    const labels = [...drawing.matchAll(/<text x="(\d+)" y="(\d+)"/g)];
    expect(labels).toHaveLength(2);
    for (const [, cx, cy] of labels) {
      expect(Number(cx)).toBeGreaterThan((x ?? 0) + (side ?? 0));
      expect(Number(cx)).toBeLessThan((x ?? 0) + (width ?? 0));
      expect(Number(cy)).toBeGreaterThan(y ?? 0);
      expect(Number(cy)).toBeLessThan((y ?? 0) + (height ?? 0));
    }
  }
});

it("keeps a playing captain’s own trip and team roster together with the right app actions", () => {
  const { svg } = guide("", channels(null, "generic", "both"), "generic");
  const copy = [...svg.matchAll(/<text [^>]+>([^<]+)<\/text>/g)].map(
    (m) => m[1],
  );
  expect(copy).toContain("Game day on your phone");
  expect(copy).toContain("Playing as a captain or alternate? Keep both apps.");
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
      "Captains &amp; alternates",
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
    expect(svg.match(/<image /g)).toHaveLength(2);
    const codes = [
      ...svg.matchAll(/<g data-link-index="\d"[^>]*>(.*?)<\/g>/gs),
    ].map((m) => m[1]);
    chosen.forEach((link, i) => {
      expect(codes[i]).toContain(`>${link.label}</text>`);
      if ("platform" in link)
        expect(codes[i]).toContain(`>${link.platform}</text>`);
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

it("uses the requested product, role and channel without inventing any other availability", () => {
  for (const [app, name, action] of [
    ["player", "Stride", "Check your jersey"],
    ["gameday", "Rally", "Mark arrivals"],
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

it("distinguishes replies before the game from arrivals at the rink", () => {
  const data = {
    app: "gameday",
    team: "Ice Club",
    links: channels(null, "generic", "both").gameday,
  } as const;
  for (const kind of ["poster", "story"] as const) {
    const svg = artwork(kind, data);
    expect(svg).toContain("Who’s in?");
    expect(svg).toContain("Check replies.");
    expect(svg).toContain("Ask a sub.");
    expect(svg).not.toContain("Mark arrivals");
  }
  const rink = artwork("game-day", data);
  expect(rink).toContain("Who’s here?");
  expect(rink).toContain("Confirm attendance");
  expect(rink).not.toMatch(/Check replies|Ask a sub/);
});

it("pairs the player's trip with the captain's team across print and social formats", () => {
  for (const kind of ["poster", "game-day", "square", "story"] as const) {
    const svg = artwork(kind, { app: "sharpen", team: "North Shore", links });
    expect(svg).toContain("Stride for your trip.");
    expect(svg).toContain("Rally for your team.");
    expect(svg).toContain("Players");
    expect(svg).toContain("Captains &amp; alternates");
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
  expect(svg).not.toMatch(/<script|<image href="x"|\ud800/);
  expect(svg).not.toContain("\u0001");
});

it("fits upper-case team names in the narrow masthead", () => {
  const team = "NORTH SHORE HOCKEY CLUB";
  const name = text(team, 955, 105, 34, 416, "end");
  expect(name).toContain('textLength="416"');
  expect(name).toContain(team);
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

it("shows a playing captain both views of the same example and links to the exact steps", () => {
  const original = channels(null, "generic", "both");
  const { svg, links: chosen } = pairedGuide("Ice & Co", original);
  expect(chosen.map(({ label }) => label)).toEqual([
    "Stride guide",
    "Rally guide",
  ]);
  expect(chosen.map(({ url }) => url)).toEqual([
    `${original.player[0]?.url}#follow-trip`,
    `${original.gameday[0]?.url}#follow-team`,
  ]);
  expect(svg).toContain("Ice &amp; Co");
  expect(svg.match(/<image [^>]*href="data:image\/webp;base64,/g)).toHaveLength(
    3,
  );
  for (const label of [
    "Follow trip",
    "Follow team",
    "iPhone · Lock Screen",
    "Android · Notifications",
    "Example game",
    "“In” is a reply.",
    "published lines if available",
    "Stride still shows your drive home.",
  ])
    expect(svg).toContain(label);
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
      const areas = Array.from(
        svg.matchAll(
          /data-link-index="(\d)" data-link-box="([\d ]+)">([\s\S]*?)<\/g>/g,
        ),
      );
      expect(areas.length).toBe(input.player.length + input.gameday.length);
      expect(chosen).toHaveLength(areas.length);
      let end = 0;
      chosen.forEach((link, index) => {
        const [, id, box = "", drawing = ""] = areas[index] ?? [];
        const [x = 0, y = 0, w = 0, h = 0] = box.split(" ").map(Number);
        expect(id).toBe(String(index));
        expect(x).toBeGreaterThan(end);
        end = x + w;
        if (index < input.player.length) expect(end).toBeLessThanOrEqual(510);
        else expect(x).toBeGreaterThan(510);
        expect(end).toBeLessThan(1020);
        expect(y + h).toBeLessThan(1320);
        const center = x + w / 2;
        const side = Number(drawing.match(/<rect [^>]*width="(\d+)"/)?.[1]);
        expect(side).toBeGreaterThan(150);
        expect(drawing).toContain(qr(link.url, center - side / 2, y, side));
        expect(drawing).toContain(`>${link.label}</text>`);
        if ("channel" in link)
          expect(drawing).toContain(`>${link.channel}</text>`);
      });
      if (player || gameday) {
        expect(svg).toContain("install TestFlight");
        expect(svg).toContain("invited Google account");
      }
    }
});
