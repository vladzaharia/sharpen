import { validFilmDetail } from "./film-detail.ts";
import type { Film } from "./film-types";

const origin = "https://skyblue-hockey.pages.dev";

function reportUrl(input: string) {
  const date =
    /^(?:https:\/\/skyblue-hockey\.pages\.dev\/)?(\d{4}-\d\d-\d\d)\/?$/.exec(
      input,
    )?.[1];
  if (
    !date ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error("Expected YYYY-MM-DD or a dated Sky Blue report URL");
  return new URL(`/${date}/`, origin);
}

function duration(value: string = "") {
  const match = /^(\d+):([0-5]\d)$/.exec(value);
  if (!match) throw new Error("Invalid ice time");
  return Number(match[1]) * 60 + Number(match[2]);
}

function count(value: string = "") {
  if (!/^\d+$/.test(value))
    throw new Error("Missing or invalid player statistic");
  return Number(value);
}

function percentage(value: string = "") {
  if (value === "—") return undefined;
  if (!/^(100|\d{1,2})%$/.test(value))
    throw new Error("Invalid zone percentage");
  return Number.parseInt(value, 10);
}

function section(html: string, heading: string) {
  const body = html.split(`<h2>${heading}</h2>`)[1]?.split("</section>")[0];
  if (!body) throw new Error(`Missing ${heading} section`);
  return body;
}

export function parseFilm(html: string, input: string) {
  const url = reportUrl(input);
  const date = new Date(url.pathname.slice(1, -1)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  if (!html.includes(`<div class="meta"><b>${date}</b>`))
    throw new Error("Report date mismatch");

  const players = section(html, "Players");
  const headings = Array.from(
    players.matchAll(/<th\b[^>]*>(.*?)<\/th>/gs),
    (m) => m[1]?.trim(),
  );
  const roster = new Map<number, Film>();
  for (const row of players.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)) {
    const cells = Array.from(
      (row[1] ?? "").matchAll(/<td\b[^>]*>(.*?)<\/td>/gs),
      (m) => (m[1] ?? "").replace(/<[^>]+>/g, "").trim(),
    );
    if (!cells.length) continue;
    const get = (heading: string) => cells[headings.indexOf(heading)];
    const number = count(get("#"));
    if (roster.has(number)) throw new Error(`Duplicate #${number}`);
    if (roster.size >= 50 || number > 99 || count(get("Shifts")) > 1000)
      throw new Error("Unexpected roster");
    const edges = get("Est.");
    roster.set(number, {
      number,
      role: "skater",
      url: new URL(`${number}/`, url).href,
      seconds: duration(get("Time on ice")),
      shifts: count(get("Shifts")),
      longest: 0,
      shiftSeconds: [],
      estimatedEdges:
        edges === undefined || edges === "—" ? undefined : count(edges),
      located: headings.includes("Located")
        ? percentage(get("Located"))
        : undefined,
      neutral: headings.includes("Neutral")
        ? percentage(get("Neutral"))
        : undefined,
      goalsFor: count(get("GF")),
      goalsAgainst: count(get("GA")),
      offensive: percentage(get("Off. zone")),
      defensive: percentage(get("Def. zone")),
      partners: [],
    });
  }
  if (!roster.size) throw new Error("No players found");

  // Chart titles contain the actual shift lengths, including estimated shifts.
  const chart = section(html, "Shift chart");
  const seen = new Set();
  for (const [, id, index, time] of chart.matchAll(
    /title="#(\d+) shift (\d+): [^"]*?, (\d+:\d\d)"/g,
  )) {
    const player = roster.get(Number(id));
    if (!player || Number(index) < 1 || Number(index) > player.shifts)
      throw new Error("Unexpected shift");
    const shift = `${Number(id)}:${Number(index)}`;
    if (seen.has(shift)) throw new Error("Duplicate shift");
    seen.add(shift);
    const seconds = duration(time);
    if (player.shiftSeconds) player.shiftSeconds[Number(index) - 1] = seconds;
    player.longest = Math.max(player.longest, seconds);
  }

  // The visible cells round to minutes. Titles give both directions in m:ss.
  const matrix = section(html, "Who plays together");
  const pairs = new Set();
  for (const [, id, partner, time] of matrix.matchAll(
    /title="#(\d+) and #(\d+): (\d+:\d\d) together"/g,
  )) {
    const player = roster.get(Number(id));
    const number = Number(partner);
    if (!player || !roster.has(number) || player.number === number)
      throw new Error("Unexpected partner");
    const key = `${id}:${partner}`;
    if (pairs.has(key)) throw new Error("Duplicate partner");
    pairs.add(key);
    const seconds = duration(time);
    if (seconds) player.partners.push({ number, seconds });
  }
  if (pairs.size !== roster.size * (roster.size - 1))
    throw new Error("Incomplete partner matrix");
  for (const player of roster.values()) {
    for (let i = 1; i <= player.shifts; i++) {
      if (!seen.has(`${player.number}:${i}`))
        throw new Error(`Missing shift for #${player.number}`);
    }
    if (!validFilmDetail(player))
      throw new Error("Check shifts and zone totals");
    player.partners.sort(
      (a, b) => b.seconds - a.seconds || a.number - b.number,
    );
  }
  return [...roster.values()];
}

export async function downloadReport(input: string, request = fetch) {
  const url = reportUrl(input);
  const response = await request(url, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error(`Report download failed (HTTP ${response.status})`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty report");
  const decoder = new TextDecoder();
  let html = "",
    size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1000000) {
      await reader.cancel();
      throw new Error("Report too large");
    }
    html += decoder.decode(value, { stream: true });
  }
  return { html: html + decoder.decode(), url };
}

export async function downloadFilm(input: string, request = fetch) {
  const { html, url } = await downloadReport(input, request);
  return parseFilm(html, url.href);
}
