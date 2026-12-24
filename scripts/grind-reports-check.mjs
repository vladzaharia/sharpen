import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicUrl } from "../src/hosts.ts";
import { checkUnreadRefresh } from "./grind-stock-check.mjs";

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
  const officePeople = by("region", "Reservations by person");
  const grindPeople = by("region", "Sharpenings by person");
  const hollow = by("region", "Usage by hollow");
  const distribution = by("figure", "Sharpenings by hollow");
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
  for (const [link, people, switcher] of [
    [office("people"), officePeople, "radio"],
    [url("reports", { by: "people" }), grindPeople, "radio"],
  ]) {
    await page.goto(link);
    await people.waitFor();
    assert.equal(await page.locator("table").count(), 1);
    const player = new URL(
      await people.getByRole("link").first().getAttribute("href"),
      link,
    );
    assert.equal(player.searchParams.get("guild"), guild);
    assert.equal(player.pathname, "/people");
    assert.equal(player.searchParams.get("player"), person.id);
    const personal = await csv("sharpen-people.csv");
    assert.ok(personal.startsWith('"Person","Discord ID"'));
    assert.ok(personal.includes('"\u0027  =2+3,""test"""'));
    await by(switcher, "By hollow").click();
    await hollow.waitFor();
    assert.equal(await page.locator("table").count(), 1);
    assert.equal(new URL(page.url()).searchParams.get("by"), "hollow");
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
  assert.deepEqual(await distribution.locator("dd").allTextContents(), [
    "28.6%",
    "23.8%",
    "19%",
    "28.6%",
  ]);
  assert.equal(
    await distribution.locator("dt").last().textContent(),
    "Other hollows",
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
  await checkUnreadRefresh(page, "Couldn’t load reports", hollow);
  assert.ok(await exportButton.isEnabled());
  await page.goto(office("unknown"));
  await hollow.waitFor();
  dashboard.people = [];
  await page.goto(office("people"));
  await page.getByText("No reservations or sharpenings.").waitFor();
  assert.ok(await exportButton.isDisabled());

  // A scheduler has normal Sessions without any operator-only report read.
  permissions({ operator: false, scheduler: true });
  const before = reads();
  await page.goto(office("people"));
  await page.getByText("Sharpening access required.").waitFor();
  assert.equal(await page.locator("table").count(), 0);
  assert.equal(await exportButton.count(), 0);
  assert.equal(reads(), before);
  dashboard.schedulingOnly = true;
  dashboard.sessions = [];
  await by("link", "Sessions", page.locator("main")).click();
  await by("heading", "Sessions").waitFor();
  assert.equal(new URL(page.url()).searchParams.has("view"), false);
  assert.equal(await exportButton.count(), 0);
}
