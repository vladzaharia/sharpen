import assert from "node:assert/strict";
import { checkLayout } from "./shared.mjs";

const role = (row, type, name) => row.getByRole(type, { name, exact: true });
const radio = (row, name) => role(row, "radio", name);
const attr = (node, key) => node.getAttribute(key);
const text = (row, value) =>
  row.getByText(String(value), { exact: true }).waitFor();
const cells = async (row) => row.locator("th,td").allTextContents();

async function attendance(page, row, tab, focused, width) {
  const range = role(row, "slider", "Attendance");
  const chart = row.locator(".ui-chart-plot");
  const read = async (at, description) => {
    assert.equal(await range.inputValue(), String(at));
    assert.equal(await attr(range, "aria-valuetext"), description);
    const [x, marker] = await row
      .locator(".ui-chart")
      .evaluate((el) => [
        el.querySelector(".ui-chart-legend strong").textContent,
        el.querySelector(".ui-chart-cursor").getAttribute("x1"),
      ]);
    assert(description.startsWith(x));
    assert(Number.isFinite(Number.parseFloat(marker)));
  };
  await read(6, "Sat, Booked 18, Walk-ins 2, Capacity 20");
  const first = radio(row, "Skaters");
  await first.press(tab);
  await focused(page, range);
  await range.press("Home");
  await read(1, "Mon, Booked 9, Walk-ins 2, Capacity 16");
  await range.press("ArrowRight");
  await read(2, "Tue, Booked 12, Walk-ins 4, Capacity 16");
  const stacked = await chart
    .locator(":scope > svg > g > rect")
    .evaluateAll((rects) =>
      rects.map((r) => [
        r.getAttribute("x"),
        r.getAttribute("y"),
        r.getAttribute("height"),
      ]),
    );
  // Monday has nine bookings and two walk-ins. The zero on Wednesday
  // still appears in the readout and table without occupying any height.
  assert.equal(stacked.length, 11);
  assert.deepEqual(stacked[0].slice(1), ["55%", "45%"]);
  assert.deepEqual(stacked[6], [stacked[0][0], "45%", "10%"]);
  const [w, h] = await chart.evaluate((el) => [
    el.clientWidth,
    el.clientHeight,
  ]);
  await chart.click({ position: { x: (w * 5) / 12, y: h / 2 } });
  await read(3, "Wed, Booked 8, Walk-ins 0, Capacity 16");
  if (width === 1440) {
    await chart.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + 16, box.y + 18);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 15, box.y + 18, { steps: 4 });
    await page.mouse.up();
    await read(6, "Sat, Booked 18, Walk-ins 2, Capacity 20");
  }
  const summary = row.locator("summary");
  await range.press(tab);
  await focused(page, summary);
  await summary.press("Enter");
  const table = role(row, "region", "Attendance");
  await table.waitFor();
  assert.deepEqual(await cells(table.locator("tbody tr").nth(2)), [
    "Wed",
    "8",
    "0",
    "16",
  ]);
  await checkLayout(page);
  await summary.press("Space");
  await table.waitFor({ state: "hidden" });
  await radio(row, "Change").check();
  await range.press("Home");
  await read(1, "Mon, Since last week -2");
  await range.press("ArrowRight");
  await range.press("ArrowRight");
  await read(3, "Wed, Since last week No data");
  const path = await attr(chart.locator("path[fill=none]"), "d");
  assert.equal(path.match(/M/g)?.length, 2, "missing days split a line");
  await range.press("ArrowRight");
  await read(4, "Thu, Since last week 0");
  await summary.click();
  assert.deepEqual(await cells(table.locator("tbody tr").nth(2)), [
    "Wed",
    "No data",
  ]);
  await radio(row, "Ice time").check();
  await read(4, "90 min, Skaters 22 · Sessions 1");
  const bubbles = await chart
    .locator("g > circle")
    .evaluateAll((nodes) =>
      nodes.map((el) => [el.getAttribute("cx"), el.getAttribute("r")]),
    );
  assert.deepEqual(
    bubbles.map((x) => x[0]),
    ["12.5%", "31.25%", "50%", "87.5%"],
  );
  assert.equal(Number(bubbles[1][1]), Number(bubbles[3][1]) * 3);
  await range.press("Home");
  await read(1, "30 min, Skaters 8 · Sessions 3");
  await summary.press("Enter");
  assert.deepEqual(await cells(table.locator("tbody tr").last()), [
    "90 min",
    "22 · Sessions 1",
  ]);
  await checkLayout(page);
  await summary.press("Enter");
  await radio(row, "Skaters").check();
}

async function share(page, row) {
  const sessions = role(row, "combobox", "Session");
  const chart = role(row, "figure", "Completed by hollow");
  const mode = async (view) =>
    assert.equal(await attr(chart, "data-view"), view);
  await mode("donut");
  assert.equal(await chart.locator(":scope > svg > circle").count(), 3);
  await radio(row, "Donut").press("ArrowRight");
  await mode("pie");
  const pie = chart.locator(":scope > svg > circle");
  assert.equal(await attr(pie.first(), "stroke-width"), "49");
  const total = await pie.evaluateAll((nodes) =>
    nodes.reduce(
      (n, el) => n + Number.parseFloat(el.getAttribute("stroke-dasharray")),
      0,
    ),
  );
  assert(Math.abs(total - 100) < 0.003);
  await radio(row, "List").check();
  await mode("list");
  assert.equal(await chart.locator(".ui-breakdown-bar").count(), 3);
  await radio(row, "Bar").check();
  const bars = chart.locator(":scope > svg > rect");
  assert.equal(await bars.count(), 3);
  assert.equal(
    new Set(
      await bars.evaluateAll((nodes) =>
        nodes.map((el) => el.getAttribute("fill")),
      ),
    ).size,
    3,
  );
  await sessions.selectOption("clinic");
  await text(chart, "Custom goalie hollow");
  assert.equal(await attr(bars.first(), "width"), "100%");
  await checkLayout(page);
  await sessions.selectOption("practice");
  await mode("list");
  await text(chart, 0);
  assert.equal(
    await chart
      .locator(".ui-breakdown-bar > span")
      .evaluate((n) => n.getBoundingClientRect().width),
    0,
  );
  await sessions.selectOption("tryout");
  await text(row, "No sharpenings.");
  assert.equal(await chart.count(), 0);
  await sessions.selectOption("all");
  await mode("bar");
  assert.deepEqual(await chart.locator("dd").allTextContents(), [
    "14",
    "6",
    "2",
  ]);
}

async function metrics(row) {
  await text(row, 76);
  await text(row, "+6");
  await role(row, "img", "Pairs per day. 8, 14, 10, 0, 11, 15, 18").waitFor();
  const meter = role(row, "meter", "Cycles left");
  assert.equal(await attr(meter, "aria-valuetext"), "23 of 40");
  const dial = row.locator(".ui-gauge circle").last();
  assert.equal(await attr(dial, "stroke-dasharray"), "28.75 100");
  await role(row, "switch", "Half circle").press("Space");
  assert.equal(await attr(dial, "stroke-dasharray"), "57.5 100");
  await text(row, "23 of 40");
}

async function drills(row) {
  const field = role(row, "switch", "Compare away");
  const table = row.locator("table");
  const traces = row.locator(".ui-radar-plot g > path");
  assert.deepEqual(await cells(table.locator("tbody tr").first()), [
    "1. Passing",
    "8",
    "9",
  ]);
  assert.equal(await traces.count(), 2);
  assert.notEqual(
    await attr(traces.first(), "stroke-dasharray"),
    await attr(traces.last(), "stroke-dasharray"),
  );
  await field.press("Space");
  assert.equal(await traces.count(), 1);
  assert.deepEqual(await cells(table.locator("tbody tr").first()), [
    "1. Passing",
    "8",
  ]);
  await field.check();
  assert.equal(await traces.count(), 2);
}

async function calendar(row) {
  const table = role(row, "table", "Sessions by day");
  const day = (n) => table.locator(`td:has(time[datetime="2027-03-${n}"])`);
  const before = await table.locator("td strong").allTextContents();
  assert.equal(before.length, 13);
  await text(day("09"), 0);
  await text(day("11"), "No data");
  await text(day("20"), 9);
  assert.equal(await day("08").evaluate((cell) => cell.cellIndex), 0);
  await role(row, "switch", "Start on Monday").press("Space");
  assert.equal(await day("08").evaluate((cell) => cell.cellIndex), 1);
  assert.deepEqual(await table.locator("td strong").allTextContents(), before);
  assert.equal(await table.locator("time").count(), 14);
}

export async function check({ page, width, tab, focused }) {
  const example = (id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
  await attendance(page, example("attendance-chart"), tab, focused, width);
  await share(page, example("hollow-share"));
  await metrics(example("session-metrics"));
  await drills(example("drill-chart"));
  await calendar(example("session-calendar"));
  assert.equal(
    await page
      .locator("#ui-examples svg")
      .evaluateAll((nodes) =>
        nodes.some((node) => /NaN|Infinity/.test(node.outerHTML)),
      ),
    false,
  );
}
