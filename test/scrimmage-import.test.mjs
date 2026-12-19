import { expect, it } from "vitest";
import { scrimmageVideo } from "../src/team/coaching/scrimmage-types.ts";
import {
  downloadScrimmage,
  parseScrimmage,
  scrimmageSource,
} from "../src/team/scrimmage-import.ts";

const { team, venue, rink: pad } = scrimmageSource;
const date = "2021-03-14";
const follow = "TEST_AUTO_1";
const rink = "TEST_PANO_2";

function report(start = 52 * 60, day = "Sun, Mar 14, 2021") {
  const clock = (at) => {
    const t = 4 * 3600 + 20 * 60 + start + at;
    const two = (n) => String(n).padStart(2, "0");
    return `${Math.floor(t / 3600)}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)} PM`;
  };
  const stat = (value, key) =>
    `<div class="kpi"><div class="v">${value}</div><div class="l">${key}</div></div>`;
  const goals = [
    { at: 60, team, side: "gf", sign: "+", numbers: [1] },
    { at: 270, team: "Copper", side: "ga", sign: "−", numbers: [1, 2] },
  ];
  const watch = (at) => 13.25 + at - 9;
  const rows = goals.map(({ at, team, side, sign, numbers }) => {
    const chips = numbers
      .map((n) => `<a href="${n}/index.html" title="PRIVATE">${n}</a>`)
      .join("");
    return `<tr><td>${clock(at)}</td><td><span class="gsign ${side}">${sign}</span>${team}</td><td><div class="chips">${chips}</div></td><td><button type="button" class="watch" data-play="${watch(at)}">Watch</button></td></tr>`;
  });
  const markers = goals.map(
    ({ at, team, side, sign }) =>
      `<button type="button" data-play="${watch(at)}" class="${side}" style="left:${at / 4.8}%" title="${team} goal at ${clock(at)}">${sign}</button>`,
  );
  return `
    <h1>${team}</h1><div class="meta"><b>${day}</b> · ${venue} · ${pad}</div>
    ${stat("8:00", "Scrimmage length")}
    ${stat("2", "Players identified")}
    ${stat("43%", "Team skater time in the offensive zone")}
    ${stat("1–1", "Score vs Copper, from the video")}
    <section><h2>Watch the scrimmage</h2>
    <div class="yt" data-auto="${follow}" data-pano="${rink}" data-auto-off="1.875" data-pano-off="-2.625" data-start="13.25">
    <button class="yt-start" type="button" data-play="13.25"><span>8:00 · starts at the opening faceoff</span></button></div></section>
    <section><h2>Goals</h2><div class="score"><b>${team}</b><strong>1–1</strong><b>Copper</b></div>
    <table><tbody>${rows.join("")}</tbody></table></section>
    <section><h2>Players</h2><table>
    <tr><th>#</th><th>Name</th><th>Time on ice</th><th>Shifts</th><th>GF</th><th>GA</th><th>Off. zone</th><th>Def. zone</th></tr>
    <tr><td>2</td><td>PRIVATE</td><td>3:00</td><td>1</td><td>0</td><td>1</td><td>—</td><td>—</td></tr>
    <tr><td>1</td><td><a href="https://invalid.example">PRIVATE</a></td><td>6:00</td><td>2</td><td>1</td><td>1</td><td>43%</td><td>57%</td></tr>
    </table></section>
    <section><h2>Shift chart</h2>${markers.join("")}
    <i style="left:0.00%;width:25.00%" title="#1 shift 1: ${clock(0)}, 2:00"></i>
    <i style="left:50.00%;width:50.00%" title="#1 shift 2: ${clock(240)}, 4:00"></i>
    <i style="left:25.00%;width:37.50%" title="#2 shift 1: ${clock(120)}, 3:00"></i>
    </section>
    <section><h2>Who plays together</h2><table><tr>
    <td title="#1 and #2: 1:00 together"></td><td title="#2 and #1: 1:00 together"></td>
    </tr></table></section>
    <script>throw new Error("PRIVATE");</script>`;
}

it("uses the same bounded dated source for complete scrimmages and player reports", async () => {
  const url = `https://skyblue-hockey.pages.dev/${date}/`;
  let calls = 0;
  const fetchPage = async (input, init) => {
    calls++;
    expect(input.href).toBe(url);
    expect(init.redirect).toBe("error");
    return new Response(report());
  };
  for (const input of [url, date])
    expect(await downloadScrimmage(input, fetchPage)).toEqual(
      parseScrimmage(report(), date),
    );
  await expect(
    downloadScrimmage(`https://bad.example/${date}`, fetchPage),
  ).rejects.toThrow("Expected");
  expect(calls).toBe(2);
  await expect(
    downloadScrimmage(date, async () => new Response("x".repeat(1_000_001))),
  ).rejects.toThrow("too large");
});

it("retains only the dated report, numbers, clocks and camera references", () => {
  const data = parseScrimmage(report(), date);
  expect(data).toMatchObject({
    date,
    rink: pad,
    opponent: "Copper",
    offensive: 43,
    startsAt: Date.parse("2021-03-15T00:12:00Z") / 1000,
    endsAt: Date.parse("2021-03-15T00:20:00Z") / 1000,
    goals: [
      { at: 60, forTeam: true, watchAt: 51, onIce: [1] },
      { at: 270, forTeam: false, watchAt: 261, onIce: [1, 2] },
    ],
    video: {
      follow: { id: follow, start: 15.125 },
      rink: { id: rink, start: 10.625 },
    },
    skaters: [
      {
        number: 2,
        role: "skater",
        shiftStarts: [120],
        shiftSeconds: [180],
        goalsFor: 0,
        goalsAgainst: 1,
      },
      {
        number: 1,
        role: "skater",
        shiftStarts: [0, 240],
        shiftSeconds: [120, 240],
        goalsFor: 1,
        goalsAgainst: 1,
        partners: [{ number: 2, seconds: 60 }],
      },
    ],
  });
  for (const skater of data.skaters) {
    const url = new URL(skater.url);
    expect(url.pathname).toBe(`/${date}/${skater.number}/`);
    expect(url.protocol).toBe("https:");
  }
  expect(JSON.stringify(data)).not.toContain(venue);
  expect(JSON.stringify(data)).not.toContain(team);
  expect(JSON.stringify(data)).not.toMatch(
    /PRIVATE|invalid\.example|<|person|name|youtube/i,
  );
});

it("uses the offset after the Sunday clock change on each DST boundary", () => {
  const autumn = parseScrimmage(report(3120, "Sun, Nov 7, 2021"), "2021-11-07");
  expect(new Date(autumn.startsAt * 1000).toISOString()).toBe(
    "2021-11-08T01:12:00.000Z",
  );
  const spring = parseScrimmage(report(0), date);
  expect(new Date(spring.startsAt * 1000).toISOString()).toBe(
    "2021-03-14T23:20:00.000Z",
  );
});

it("applies both camera offsets to the opening, without reusing the goal button's lead-in", () => {
  const { video, goals } = parseScrimmage(report(), date);
  expect(scrimmageVideo(video.follow, goals[0].at)).toBe(
    `https://www.youtube.com/watch?v=${follow}&t=75s`,
  );
  expect(scrimmageVideo(video.rink, goals[0].at)).toBe(
    `https://www.youtube.com/watch?v=${rink}&t=70s`,
  );
  const early = parseScrimmage(report().replace("-2.625", "-14.5"), date);
  expect(scrimmageVideo(early.video.rink)).toMatch(/&t=0s$/);
  expect(scrimmageVideo(early.video.rink, 60)).toMatch(/&t=58s$/);
});

it("preserves independently rounded shifts and the whole published duration", () => {
  const html = report(3140)
    .replace("width:50.00%", "width:49.80%")
    .replace(", 4:00", ", 3:59");
  const data = parseScrimmage(html, date);
  expect(data.endsAt - data.startsAt).toBe(480);
  expect(data.skaters[1]).toMatchObject({
    seconds: 360,
    shiftSeconds: [120, 239],
  });
  expect(new Date(data.endsAt * 1000).toISOString()).toBe(
    "2021-03-15T00:20:20.000Z",
  );
});

it("accepts neither a different day nor a guessed date or an out-of-class report", () => {
  for (const bad of [
    undefined,
    "",
    "2021-3-14",
    "2021-02-29",
    "2021-03-21",
    `${date}/`,
    `https://invalid.example/${date}`,
  ])
    expect(() => parseScrimmage(report(), bad)).toThrow();
  expect(() =>
    parseScrimmage(report(3120, "Sat, Mar 13, 2021"), "2021-03-13"),
  ).toThrow("Sunday");
  for (const start of [-1, 3141, 3600])
    expect(() => parseScrimmage(report(start), date)).toThrow("class window");
});

it.each([
  ["changed date", "Mar 14", "Mar 15"],
  ["duplicate heading", "<h2>Players", "<h2>Players</h2><h2>Players"],
  ["missing rink", ` · ${pad}`, ""],
  ["different rink", pad, "Other Pad"],
  ["different venue", venue, "Other Arena"],
  ["unclosed section", "</section>", ""],
  ["markup in rink", pad, "<a>PRIVATE</a>"],
  ["URL in rink", pad, "https://invalid.example"],
  ["bad duration", "8:00", "7:60"],
  ["conflicting duration", "8:00 ·", "7:55 ·"],
  ["count mismatch", ">2</div>", ">3</div>"],
  ["bad percentage", ">43%</div>", ">101%</div>"],
  ["missing camera", `data-auto="${follow}"`, ""],
  ["bad ID", follow, "bad?id=1234"],
  ["long ID", rink, `${rink}a`],
  ["short ID", follow, "bad"],
  ["duplicate camera", follow, rink],
  ["attribute lookalike", "data-auto=", "other-data-auto="],
  ["ambiguous duplicate", "data-auto=", "data-auto='bad' data-auto="],
  [
    "conflicting controls",
    'data-play="13.25"',
    'data-play="0" data-play="13.25"',
  ],
  ["missing offset", 'data-auto-off="1.875"', ""],
  ["invalid offset", "1.875", "1.875xxx"],
  ["infinite offset", "-2.625", "Infinity"],
  [
    "duplicate offset",
    'data-auto-off="1.875"',
    'data-auto-off="1" data-auto-off="2"',
  ],
  ["bad start", 'data-start="13.25"', 'data-start="-1"'],
  ["different start", 'data-play="13.25"', 'data-play="0"'],
  ["different team", `<h1>${team}`, "<h1>Copper"],
  ["different score", "<strong>1–1", "<strong>2–0"],
  ["different opponent", "Score vs Copper", "Score vs Yellow"],
  ["bad goal side", "gsign gf", "gsign ga"],
  ["bad goal team", `</span>${team}`, "</span>Copper"],
  ["missing goal", "<tr><td>5:13:00 PM", "<tr><td>"],
  ["goal row omitted", "<tr><td>5:13:00 PM", "<td>5:13:00 PM"],
  [
    "goal marker missing second",
    `${team} goal at 5:13:00 PM`,
    `${team} goal at 5:13 PM`,
  ],
  ["goal before start", "5:13:00 PM", "5:11:59 PM"],
  ["goal clock changed", "5:16:30 PM", "5:16:29 PM"],
  ["different goal in chart", `${team} goal at`, "Copper goal at"],
  ["unknown goal skater", ">1</a>", ">9</a>"],
  ["duplicate goal skater", ">1</a>", ">1</a><a>1</a>"],
  ["unreadable skater", ">1</a>", ">1</a><a>bad</a>"],
  ["on-ice total mismatch", "<td>0</td>", "<td>1</td>"],
  ["bad clock", "5:12:00 PM", "5:12:60 PM"],
  ["morning", "5:12:00 PM", "5:12:00 AM"],
  ["no faceoff", "left:0.00%", "left:1.00%"],
  ["wrong position", "left:25.00%", "left:20.00%"],
  ["duplicated heading", "<th>GF</th>", "<th>GF</th><th>GF</th>"],
  ["truncated player", "<td>57%</td>", ""],
  ["shift one second late", "5:14:00 PM", "5:14:01 PM"],
  ["shift after end", "5:16:00 PM", "5:16:01 PM"],
  ["duplicate shift", "#1 shift 2", "#1 shift 1"],
  ["unknown jersey", "#1 shift 2", "#9 shift 2"],
  ["missing overlap", "#1 and #2", "removed"],
  ["conflicting overlap", "#1 and #2: 1:00", "#1 and #2: 1:02"],
])("rejects %s", (_label, from, to) => {
  const html = report();
  expect(html).toContain(from);
  expect(() => parseScrimmage(html.replace(from, to), date)).toThrow();
});

it("rejects a consistent but false playback offset and marker outside the session", () => {
  const html = report();
  expect(() =>
    parseScrimmage(
      html.replaceAll('data-play="64.25"', 'data-play="5000"'),
      date,
    ),
  ).toThrow();
  expect(() =>
    parseScrimmage(html.replaceAll("5:16:30 PM", "5:21:30 PM"), date),
  ).toThrow();
});

it("keeps the explicit unknown count without crediting a skater for a missing jersey", () => {
  const source = report().replace(
    "</a></div></td>",
    "</a><span>+1 not identified</span></div></td>",
  );
  const actual = parseScrimmage(source, date);
  expect(actual.goals).toEqual([
    { at: 60, forTeam: true, watchAt: 51, onIce: [1], unmatched: 1 },
    { at: 270, forTeam: false, watchAt: 261, onIce: [1, 2] },
  ]);
  expect(actual.skaters).toEqual(parseScrimmage(report(), date).skaters);
  for (const bad of ["+0", "+5", "+9", "+x", "-1", "+1.5"])
    expect(() => parseScrimmage(source.replace("+1", bad), date)).toThrow();
  expect(() =>
    parseScrimmage(
      source.replace(
        "</span></div>",
        "</span><span>+1 not identified</span></div>",
      ),
      date,
    ),
  ).toThrow();
});

it("requires report data outside script and comment blocks", () => {
  const html = report();
  for (const hidden of [`<!--${html}-->`, `<script>${html}</script>`])
    expect(() => parseScrimmage(hidden, date)).toThrow();
});

it("rejects an internally consistent report from a different team", () => {
  expect(() => parseScrimmage(report().replaceAll(team, "Mint"), date)).toThrow(
    "team",
  );
});

it("keeps a fractional watch time and clamps a pre-faceoff jump only at zero", () => {
  const source = report().replaceAll('data-play="64.25"', 'data-play="64.875"');
  const { goals, video } = parseScrimmage(source, date);
  expect(goals[0]).toEqual({
    at: 60,
    forTeam: true,
    watchAt: 51.625,
    onIce: [1],
  });
  expect(scrimmageVideo(video.follow, goals[0].watchAt)).toMatch(/&t=66s$/);
  expect(scrimmageVideo(video.rink, goals[0].watchAt)).toMatch(/&t=62s$/);
  const early = report()
    .replaceAll("5:13:00 PM", "5:12:04 PM")
    .replace("left:12.5%", "left:0.83%")
    .replaceAll('data-play="64.25"', 'data-play="8.25"');
  expect(parseScrimmage(early, date).goals[0]).toMatchObject({
    at: 4,
    watchAt: 0,
  });
});

it("leaves the reported unknown slot open even with an overlapping numbered shift", () => {
  const source = report()
    .replace(
      '<a href="2/index.html" title="PRIVATE">2</a>',
      "<span>+1 not identified</span>",
    )
    .replace("<td>0</td><td>1</td>", "<td>0</td><td>0</td>");
  const { goals, skaters } = parseScrimmage(source, date);
  expect(goals[1]).toEqual({
    at: 270,
    forTeam: false,
    watchAt: 261,
    onIce: [1],
    unmatched: 1,
  });
  expect(skaters[0]).toMatchObject({
    number: 2,
    shiftStarts: [120],
    shiftSeconds: [180],
    goalsAgainst: 0,
  });
});
