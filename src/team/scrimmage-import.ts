import { Temporal } from "@js-temporal/polyfill";
import type {
  ScrimmageReport,
  ScrimmageSkater,
} from "./coaching/scrimmage-types.ts";
import { downloadReport, parseFilm } from "./film-import.ts";

// These are the public report headings. A date alone cannot select a class.
export const scrimmageSource = Object.freeze({
  team: "Sky Blue",
  venue: "Kraken Community Iceplex",
  rink: "Virginia Mason Franciscan Health Rink",
});

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error(`Invalid scrimmage ${field}`);
}

function one(text: string, pattern: RegExp, field: string) {
  const matches = text.matchAll(pattern);
  const match = matches.next().value;
  check(match && matches.next().done, field);
  return match;
}

function section(html: string, heading: string) {
  const parts = html.split(`<h2>${heading}</h2>`);
  const end = parts[1]?.indexOf("</section>");
  check(
    parts.length === 2 && parts[1] && end !== undefined && end > 0,
    heading,
  );
  const body = parts[1].slice(0, end);
  check(!body.includes("<section") && !body.includes("<h2>"), heading);
  return body;
}

function label(value: string | undefined) {
  check(
    value &&
      /^[\p{L}\d][\p{L}\d '’-]{0,79}$/u.test(value) &&
      value.trim() === value,
    "label",
  );
  return value;
}

function classStart(date: string) {
  check(typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date), "date");
  const day = Temporal.PlainDate.from(date, { overflow: "reject" });
  check(day.dayOfWeek === 7, "Sunday");
  return (
    day.toPlainDateTime("16:20").toZonedDateTime("America/Los_Angeles", {
      disambiguation: "reject",
    }).epochMilliseconds / 1000
  );
}

// Seconds since the start of class. The Pacific offset is constant during class,
// including on Sundays when the clocks change earlier in the day.
function clock(value: string | undefined) {
  const m = /^([45]):([0-5]\d):([0-5]\d) PM$/.exec(value ?? "");
  check(m, "wall clock");
  return ((Number(m[1]) - 4) * 60 + Number(m[2]) - 20) * 60 + Number(m[3]);
}

function summary(html: string) {
  const meta = one(
    html,
    /<div class="meta"><b>[^<]+<\/b> · ([^<·]+) · ([^<·]+)<\/div>/g,
    "rink",
  );
  const team = one(html, /<h1>([^<]+)<\/h1>/g, "team")[1];
  check(team === scrimmageSource.team, "team");
  check(
    meta[1] === scrimmageSource.venue && meta[2] === scrimmageSource.rink,
    "rink",
  );
  const stats = [
    ...html.matchAll(
      /<div class="v">([^<]+)<\/div><div class="l">([^<]+)<\/div>/g,
    ),
  ];
  check(stats.length === 4, "totals");
  const get = (key: string) => stats.find((m) => m[2] === key)?.[1] ?? "";
  const length = get("Scrimmage length");
  const time = /^(\d{1,2}):([0-5]\d)$/.exec(length);
  const count = get("Players identified");
  const zone = get("Team skater time in the offensive zone");
  check(
    time && /^\d{1,2}$/.test(count) && /^(100|\d{1,2})%$/.test(zone),
    "totals",
  );
  const goals = section(html, "Goals");
  const score = one(
    goals,
    /<div class="score"><b>([^<]+)<\/b><strong>(\d{1,2})–(\d{1,2})<\/strong><b>([^<]+)<\/b><\/div>/g,
    "score",
  );
  const opponent = label(score[4]);
  check(
    score[1] === team &&
      opponent !== team &&
      get(`Score vs ${opponent}, from the video`) === `${score[2]}–${score[3]}`,
    "score",
  );
  return {
    rink: meta[2],
    team,
    opponent,
    length,
    duration: Number(time[1]) * 60 + Number(time[2]),
    offensive: Number.parseInt(zone, 10),
    count: Number(count),
    goals,
    gf: Number(score[2]),
    ga: Number(score[3]),
  };
}

function cameras(html: string, length: string) {
  const watch = section(html, "Watch the scrimmage");
  const box = one(watch, /<div class="yt" ([^>]+)>/g, "cameras");
  const attrs = new Map<string, string>();
  for (const attr of (box[1] ?? "").trim().split(/\s+/)) {
    const item = /^data-(auto|pano|auto-off|pano-off|start)="([^"]+)"$/.exec(
      attr,
    );
    check(item?.[1] && item[2] && !attrs.has(item[1]), "camera attribute");
    attrs.set(item[1], item[2]);
  }
  function seconds(key: string) {
    const value = attrs.get(key);
    check(value && /^-?\d{1,5}(?:\.\d{1,6})?$/.test(value), "camera time");
    return Number(value);
  }
  const base = seconds("start");
  const play = one(
    watch,
    /<button class="yt-start" type="button" data-play="(\d+(?:\.\d+)?)">/g,
    "opening faceoff",
  );
  check(
    base >= 0 &&
      Number(play[1]) === base &&
      watch.includes(`<span>${length} · starts at the opening faceoff</span>`),
    "opening faceoff",
  );
  function feed(key: string) {
    const id = attrs.get(key);
    check(id && /^[\w-]{11}$/.test(id), "camera ID");
    // Keep the fractional alignment. The viewer floors and clamps only after
    // adding the requested event time, just as the report's player does.
    return { id, start: base + seconds(`${key}-off`) };
  }
  const follow = feed("auto"),
    rink = feed("pano");
  check(follow.id !== rink.id, "duplicate camera");
  return { base, video: { follow, rink } };
}

// The chart prints percentages to two decimals. Wall clocks drop the
// fractional second, so a timestamp may precede the bar but never follow it
// by more than the chart's rounding error.
function onChart(left: string | undefined, at: number, duration: number) {
  const percent = Number(left);
  const delta = (percent * duration) / 100 - at;
  const error = duration / 20000;
  return (
    percent >= 0 && percent <= 100 && delta >= -error && delta <= 1 + error
  );
}

function shifts(chart: string, skaters: ScrimmageSkater[], duration: number) {
  const bars = [
    ...chart.matchAll(
      /<i style="left:([\d.]+)%;width:([\d.]+)%" title="#(\d+) shift (\d+): ([^",]+), \d+:\d\d"><\/i>/g,
    ),
  ];
  check(
    bars.length === skaters.reduce((n, s) => n + s.shifts, 0) &&
      bars.length === chart.split("<i ").length - 1,
    "shift chart",
  );
  const first = bars.find((bar) => Number(bar[1]) === 0);
  check(first, "opening shift");
  const start = clock(first[5]);
  // The class ends at 17:20. The final whistle in the reports can run up to
  // 17 seconds over. Keep the published duration with a 20-second ceiling.
  check(
    start >= 0 && start < 3600 && duration > 0 && start + duration <= 3620,
    "class window",
  );
  let last = 0;
  for (const [, left, width, number, index, time] of bars) {
    const skater = skaters.find((s) => s.number === Number(number));
    const i = Number(index) - 1;
    const seconds = skater?.shiftSeconds[i];
    const at = clock(time) - start;
    check(
      skater && seconds && at >= 0 && at + seconds <= duration,
      "shift time",
    );
    // Shift lengths round to the nearest second.
    check(
      onChart(left, at, duration) &&
        Number(width) > 0 &&
        Number(left) + Number(width) <= 100.01 &&
        Math.abs((Number(width) * duration) / 100 - seconds) <=
          0.5 + duration / 20000,
      "shift position",
    );
    skater.shiftStarts[i] = at;
    last = Math.max(last, at + seconds);
  }
  check(duration - last <= 1, "last shift");
  for (const s of skaters) {
    let end = 0;
    for (const [i, seconds] of s.shiftSeconds.entries()) {
      const at = s.shiftStarts[i];
      check(at !== undefined && at >= end, "shift order");
      end = at + seconds;
    }
    for (const p of s.partners) {
      const other = skaters.find((r) => r.number === p.number);
      check(
        p.seconds <= s.seconds &&
          other?.partners.some(
            (r) => r.number === s.number && r.seconds === p.seconds,
          ),
        "shared ice",
      );
    }
  }
  return start;
}

function events(
  info: ReturnType<typeof summary>,
  chart: string,
  start: number,
  base: number,
  skaters: ScrimmageSkater[],
) {
  const body = one(info.goals, /<tbody>(.*?)<\/tbody>/gs, "goals")[1] ?? "";
  const rows = [...body.matchAll(/<tr>(.*?)<\/tr>/gs)];
  const markers = [
    ...chart.matchAll(
      /<button type="button" data-play="([\d.]+)" class="(gf|ga)" style="left:([\d.]+)%" title="([^"]+) goal at ([^"]+)"/g,
    ),
  ];
  check(
    rows.length === info.gf + info.ga &&
      markers.length === rows.length &&
      chart.split("<button ").length === markers.length + 1 &&
      body.replace(/<tr>.*?<\/tr>/gs, "").trim() === "",
    "goal count",
  );
  const totals = new Map(skaters.map((s) => [s.number, { gf: 0, ga: 0 }]));
  const goals: ScrimmageReport["goals"] = [];
  for (const [i, row] of rows.entries()) {
    const cells = row[1] ?? "";
    const m =
      /^<td>([^<]+)<\/td><td><span class="gsign (gf|ga)">([+−])<\/span>([^<]+)<\/td><td><div class="chips">(.*?)<\/div><\/td><td><button type="button" class="watch" data-play="(\d+(?:\.\d+)?)">[^<]+<\/button><\/td>$/s.exec(
        cells,
      );
    check(m, "goal");
    const [, time, side, sign, team, chips, play] = m;
    const forTeam = side === "gf";
    check(
      team === (forTeam ? info.team : info.opponent) &&
        sign === (forTeam ? "+" : "−"),
      "goal team",
    );
    // Watch links have up to nine seconds of lead-in. They are not the
    // time of the goal, which is given by the wall clock.
    const at = clock(time) - start;
    const lead = base + at - Number(play);
    const marker = markers[i];
    check(
      at >= 0 &&
        at <= info.duration &&
        at > (goals.at(-1)?.at ?? -1) &&
        marker &&
        marker[1] === play &&
        marker[2] === side &&
        marker[4] === team &&
        marker[5] === time &&
        lead >= 0 &&
        lead <= 9 &&
        onChart(marker[3], at, info.duration),
      "goal time",
    );
    // Only identified jerseys contribute to on-ice totals. Never fill gaps
    // from the shift chart, even when one player appears to fit.
    const seen = new Set<number>();
    const links = /<a href="(\d{1,2})\/index.html"(?: title="[^"]*")?>\1<\/a>/g;
    check(chips !== undefined, "goal skaters");
    const remainder = chips.replace(links, "").trim();
    const missing = /^<span>\+([1-5]) not identified<\/span>$/.exec(remainder);
    check(!remainder || missing, "goal skaters");
    const unmatched = Number(missing?.[1] ?? 0);
    for (const [, value] of chips.matchAll(links)) {
      const number = Number(value);
      const player = totals.get(number);
      check(player && !seen.has(number), "goal skaters");
      seen.add(number);
      if (forTeam) player.gf++;
      else player.ga++;
    }
    check(
      seen.size + unmatched > 0 && seen.size + unmatched <= 5,
      "goal skaters",
    );
    goals.push({
      at,
      forTeam,
      watchAt: Math.max(0, Number(play) - base),
      onIce: [...seen],
      ...(unmatched ? { unmatched } : {}),
    });
  }
  check(goals.filter((g) => g.forTeam).length === info.gf, "goal score");
  for (const s of skaters) {
    const total = totals.get(s.number);
    check(
      total && total.gf === s.goalsFor && total.ga === s.goalsAgainst,
      "on-ice goals",
    );
  }
  return goals;
}

export async function downloadScrimmage(input: string, request = fetch) {
  const { html, url } = await downloadReport(input, request);
  return parseScrimmage(html, url.pathname.slice(1, -1));
}

export function parseScrimmage(html: string, date: string): ScrimmageReport {
  const base = classStart(date);
  check(typeof html === "string" && html.length <= 1_000_000, "report");
  const page = html.replace(
    /<!--.*?-->|<script\b[^>]*>.*?<\/script>|<style\b[^>]*>.*?<\/style>/gis,
    "",
  );
  check(page.split('<div class="meta">').length === 2, "date");
  const info = summary(page);
  const camera = cameras(page, info.length);
  const chart = section(page, "Shift chart");
  section(page, "Players");
  section(page, "Who plays together");
  const skaters = parseFilm(page, date).map((s): ScrimmageSkater => {
    check(
      s.role === "skater" && s.shiftSeconds && s.seconds <= info.duration,
      "skater",
    );
    return {
      ...s,
      role: "skater",
      shiftSeconds: s.shiftSeconds,
      shiftStarts: [],
    };
  });
  check(skaters.length === info.count, "roster size");
  const start = shifts(chart, skaters, info.duration);
  const startsAt = base + start;
  return {
    date,
    startsAt,
    endsAt: startsAt + info.duration,
    rink: info.rink,
    opponent: info.opponent,
    offensive: info.offensive,
    goals: events(info, chart, start, camera.base, skaters),
    video: camera.video,
    skaters,
  };
}
