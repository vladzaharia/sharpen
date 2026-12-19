import { expect, it, vi } from "vitest";
import { downloadFilm, parseFilm } from "../src/team/film-import.ts";

const date = "2026-12-13";
const url = "https://skyblue-hockey.pages.dev/2026-12-13/";
const report = `
<div class="meta"><b>Sun, Dec 13, 2026</b></div>
<section><h2>Players</h2><table>
<thead><tr><th>#</th><th>Name</th><th>Time on ice</th><th>Shifts</th>
<th title="Against">GA</th><th>GF</th><th>Off. zone</th><th>Def. zone</th></tr></thead>
<tbody>
<tr class="go"><td><a href="12/index.html">12</a></td><td>PRIVATE</td>
<td><div><i></i>4:05</div></td><td>2</td><td>1</td><td>3</td><td>0%</td><td>100%</td></tr>
<tr><td>7</td><td>PRIVATE</td><td>2:00</td><td>1</td><td>0</td><td>1</td><td>—</td><td>—</td></tr>
</tbody></table></section>
<section><h2>Shift chart</h2>
<i title="#7 shift 1: 5:00:00 PM, 2:00"></i>
<i title="#12 shift 1: 5:00:00 PM, 1:09"></i>
<i title="#12 shift 2: 5:03:00 PM, 2:56"></i>
</section>
<section><h2>Who plays together</h2>
<table><tr><td title="#7 and #12: 1:09 together">1</td></tr>
<tr><td title="#12 and #7: 1:09 together">1</td></tr></table></section>`;

it("downloads one dated page and exports only skater observations for Rally", async () => {
  const request = vi.fn(async () => new Response(report));
  const rows = await downloadFilm(date, request);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].href).toBe(url);
  expect(rows).toEqual(parseFilm(report, url));
  expect(JSON.parse(JSON.stringify(rows))).toEqual([
    {
      number: 12,
      role: "skater",
      url: `${url}12/`,
      seconds: 245,
      shifts: 2,
      longest: 176,
      shiftSeconds: [69, 176],
      goalsFor: 3,
      goalsAgainst: 1,
      offensive: 0,
      defensive: 100,
      partners: [{ number: 7, seconds: 69 }],
    },
    {
      number: 7,
      role: "skater",
      url: `${url}7/`,
      seconds: 120,
      shifts: 1,
      longest: 120,
      shiftSeconds: [120],
      goalsFor: 1,
      goalsAgainst: 0,
      partners: [{ number: 12, seconds: 69 }],
    },
  ]);
});

it("keeps neutral, location coverage, estimated boundaries and independently rounded lengths", () => {
  const enriched = report
    .replace(
      "<th>Def. zone</th>",
      "<th>Def. zone</th><th>Neutral</th><th>Located</th><th>Est.</th>",
    )
    .replace("<td>100%</td>", "<td>40%</td><td>59%</td><td>74%</td><td>1</td>")
    .replace(
      "<td>—</td><td>—</td>",
      "<td>—</td><td>—</td><td>—</td><td>0%</td><td>—</td>",
    )
    .replace("5:00:00 PM, 1:09", "5:00:00 PM, 1:10");
  const [first, second] = parseFilm(enriched, date);
  expect(first).toMatchObject({
    neutral: 59,
    located: 74,
    estimatedEdges: 1,
    seconds: 245,
    shiftSeconds: [70, 176],
  });
  expect(second.located).toBe(0);
  expect(second.neutral).toBeUndefined();
  expect(second.estimatedEdges).toBeUndefined();
  for (const html of [
    enriched.replace("59%", "71%"),
    enriched.replace("1:10", "1:20"),
    enriched.replace("74%", "101%"),
  ])
    expect(() => parseFilm(html, date)).toThrow();
});

it("omits zero overlaps", () => {
  const rows = parseFilm(
    report.replaceAll("1:09 together", "0:00 together"),
    date,
  );
  expect(rows.map((row) => row.partners)).toEqual([[], []]);
});

it.each([
  ["2026-12-06", report, "date mismatch"],
  [date, report.replace("100%", "101%"), "percentage"],
  [date, report.replace("4:05", "4:60"), "ice time"],
  [date, report.replace("#12 shift 2", "#12 shift 1"), "Duplicate shift"],
  [date, report.replace("#7 and #12", "unknown"), "Incomplete partner matrix"],
  [date, report.replace("<td>7</td>", "<td>12</td>"), "Duplicate"],
])("rejects invalid reports (%s) case %#", (input, html, message) => {
  expect(() => parseFilm(html, input)).toThrow(message);
});

it("rejects invalid dates and foreign URLs before fetching", async () => {
  const request = vi.fn();
  for (const input of [
    "2026-02-30",
    "https://example.org/2026-12-13/",
    `${url}12/`,
  ]) {
    await expect(downloadFilm(input, request)).rejects.toThrow("Expected");
  }
  expect(request).not.toHaveBeenCalled();
});

it("reports HTTP failures", async () => {
  await expect(
    downloadFilm(url, async () => new Response(null, { status: 404 })),
  ).rejects.toThrow("HTTP 404");
});
