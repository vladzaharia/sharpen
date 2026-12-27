import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicUrl } from "../src/hosts.ts";
import { checkUnreadRefresh } from "./grind-stock-check.mjs";

/** Every count is in view, no face touches a name and every bar starts on one line. */
async function checkRows(page, said) {
  const before = page.viewportSize();
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const faults = await page.locator("main table").evaluate((table) => {
      const found = [];
      const box = (element) => element.getBoundingClientRect();
      const room = box(table.parentElement);
      const bars = new Set();
      for (const row of table.tBodies[0].rows) {
        const [face, name] = [...row.cells[0].firstElementChild.children].map(
          box,
        );
        const word = row.cells[0].querySelector("b").textContent;
        if (name.left - face.right < 8) found.push(`${word} touches its face`);
        const middle = (part) => part.top + part.height / 2;
        if (Math.abs(middle(name) - middle(face)) > 2)
          found.push(`${word} is off its line`);
        const last = row.cells[3].querySelector("b");
        if (!last.checkVisibility() || box(last).right > room.right + 1)
          found.push(`${word} hides its count`);
        bars.add(Math.round(box(row.cells[3].querySelector("i")).left));
      }
      if (bars.size > 1) found.push(`bars start at ${[...bars]}`);
      if (table.scrollWidth > table.parentElement.clientWidth + 1)
        found.push("the table is wider than its room");
      return found;
    });
    assert.deepEqual(faults, [], `${said} at ${width}`);
  }
  await page.setViewportSize(before);
}

/** Both report entry points use the same grants, table and export. */
export async function checkGrindReports({
  page,
  origin,
  guild,
  url,
  by,
  dashboard,
  permissions,
  reads,
}) {
  const office = (by) =>
    publicUrl(
      `/sessions?guild=${guild}&view=reports${by ? `&by=${by}` : ""}`,
      origin,
    );
  // Front Office keeps its page of tables; Grind has a page of its own.
  const officePeople = by("region", "Sharpenings by person");
  const grindPeople = by("region", "Sharpenings by person");
  const hollow = by("region", "Usage by hollow");
  const distribution = by("list", "Sharpened by hollow");
  const exportButton = by("button", "Export CSV");
  const person = dashboard.people[0];
  person.name = '  =2+3,"test"';
  const csv = async (filename) => {
    const pending = page.waitForEvent("download");
    await exportButton.click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), filename);
    return readFile(await download.path(), "utf8");
  };
  for (const [link, people, switcher, beside] of [
    // In Front Office a person opens beside the report.
    [office("people"), officePeople, "radio", true],
    [url("reports", { by: "people" }), grindPeople, "radio", false],
  ]) {
    await page.goto(link);
    await people.waitFor();
    assert.equal(await page.locator("table").count(), 1);
    await checkRows(page, "By person");
    const player = new URL(
      await people.getByRole("link").first().getAttribute("href"),
      link,
    );
    assert.equal(player.searchParams.get("guild"), guild);
    assert.equal(player.pathname, beside ? "/sessions" : "/people");
    assert.equal(
      player.searchParams.get(beside ? "side" : "player"),
      beside ? `person/${person.id}` : person.id,
    );
    const personal = await csv("sharpen-people.csv");
    assert.ok(personal.startsWith('"Person","Discord ID"'));
    assert.ok(personal.includes('"\u0027  =2+3,""test"""'));
    await by(switcher, "By hollow").click();
    await hollow.waitFor();
    assert.equal(await page.locator("table").count(), 1);
    assert.equal(new URL(page.url()).searchParams.get("by"), "hollow");
    await checkRows(page, "By hollow");
    await page.reload();
    await hollow.waitFor();
    const aggregate = await csv("sharpen-hollows.csv");
    assert.ok(
      aggregate.startsWith(
        '"Hollow","Reserved","Sharpened","Cycles left","Cycle capacity"',
      ),
    );
    assert.ok(!aggregate.includes(person.id));
    assert.ok(!aggregate.includes(person.name));
  }
  // Summarize longer lists without turning reservations into completed work.
  const previous = dashboard.hollows;
  dashboard.hollows = previous.map((h, i) => ({
    ...h,
    completed: i < 6 ? i + 1 : 0,
    reserved: 19,
  }));
  await page.goto(office());
  await hollow.waitFor();
  assert.deepEqual(
    (await distribution.locator("small").allTextContents()).sort(),
    ["10%", "14%", "19%", "24%", "29%", "5%"],
  );
  dashboard.hollows = previous.map((h) => ({
    ...h,
    completed: 0,
    reserved: 19,
  }));
  await page.reload();
  await hollow.waitFor();
  assert.equal(await distribution.count(), 0);
  // Grind shows each hollow's share of completed work, never of reservations.
  const share = by("list", "Sharpened by hollow");
  dashboard.hollows = previous.map((h, i) => ({
    ...h,
    completed: i < 6 ? i + 1 : 0,
    reserved: 19,
  }));
  await page.goto(url("reports"));
  await hollow.waitFor();
  assert.deepEqual(await share.locator("small").allTextContents(), [
    "29%",
    "24%",
    "19%",
    "14%",
    "10%",
    "5%",
  ]);
  dashboard.hollows = previous.map((h) => ({
    ...h,
    completed: 0,
    reserved: 19,
  }));
  await page.reload();
  await hollow.waitFor();
  assert.equal(await share.count(), 0);
  dashboard.hollows = previous;
  await page.reload();
  await hollow.waitFor();
  // A period stands in the address; one with nothing in it says so.
  await page.route("**/api/report?*", (route) =>
    route.fulfill({
      json: {
        hollows: previous.map(({ id }) => ({ id, reserved: 0, completed: 0 })),
        people: [],
        completed: 0,
      },
    }),
  );
  await by("button", "Period, All").click();
  await page.getByRole("menuitem", { name: "Season" }).click();
  await page.getByText("No sharpenings this season").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("period"), "season");
  await page.reload();
  await page.getByText("No sharpenings this season").waitFor();
  await page.goBack();
  await page.goto(url("reports"));
  await hollow.waitFor();
  await page.unroute("**/api/report?*");
  await checkUnreadRefresh(page, "Couldn’t load reports", hollow);
  assert.ok(await exportButton.isEnabled());
  await page.goto(office("unknown"));
  await hollow.waitFor();
  dashboard.people = [];
  await page.goto(office("people"));
  await page.getByText("No bookings or sharpenings").waitFor();
  assert.ok(await exportButton.isDisabled());

  // Somebody who only schedules gets the schedule, without any operator-only report read.
  permissions({ operator: false, scheduler: true });
  const before = reads();
  await page.goto(office("people"));
  await page.getByText("Sharpening access required").waitFor();
  assert.equal(await page.locator("table").count(), 0);
  assert.equal(await exportButton.count(), 0);
  assert.equal(reads(), before);
  dashboard.schedulingOnly = true;
  dashboard.sessions = [];
  await by("link", "Sessions", page.locator("main")).click();
  await by("heading", "Schedule").waitFor();
  assert.equal(new URL(page.url()).searchParams.has("view"), false);
  assert.equal(await exportButton.count(), 0);
}
