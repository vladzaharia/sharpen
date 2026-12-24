import assert from "node:assert/strict";
import { targetSize } from "./office-navigation.mjs";

const at = Date.parse("2026-12-10T20:00:00Z");
const report = (n, patch = {}) => ({
  id: `20000000-0000-4000-8000-00000000000${n}`,
  kind: "user",
  subject: "skater",
  context: "Harbor Hockey",
  details: "Kept sending the same message after being asked to stop.",
  submittedAt: at - n * 3600_000,
  discordId: `30000000000000000${n}`,
  ...patch,
});
const reports = [
  report(1, {
    kind: "content",
    subject:
      "Šiaurėsledas東京ニットアイスホッケーČeskárepublikazimnístadionpřílišdlouhýnázev",
    context: "North Shore Skaters With A Very Long Name Indeed",
    details: `A link that never ends:\nhttps://example.test/${"a".repeat(140)}\n\nAnd a second paragraph.`,
  }),
  report(2),
];
const asked = (id, removed) => ({
  id,
  accountId: `40000000-0000-4000-8000-00000000000${id}`,
  discordId: `50000000000000000${id}`,
  requestedAt: at - id * 86_400_000,
  removed,
});
const requests = [asked(1, true), asked(2, false)];

/** The two private inboxes: their reads, their forms and their states. */
export async function checkInboxes(page, { origin, output, name, noOverflow }) {
  let held = { reports, requests };
  let more = true;
  let readStatus = 200;
  let writeStatus = 200;
  const writes = [];
  const reads = [];
  await page.route(`${origin}/api/platform/{reports,deletions}**`, (route) => {
    const url = new URL(route.request().url());
    assert.equal(route.request().method(), "GET");
    const which = url.pathname.endsWith("reports") ? "reports" : "requests";
    const number = Number(url.searchParams.get("page"));
    reads.push(`${which}:${number}`);
    return route.fulfill(
      readStatus === 200
        ? {
            json: {
              csrf: "csrf-token",
              [which]: number === 1 ? held[which] : held[which].slice(1, 2),
              more: number === 1 && more,
            },
          }
        : { status: readStatus, json: { error: "Unable to read." } },
    );
  });
  const posted = async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const headers = await request.allHeaders();
    writes.push({
      path: new URL(request.url()).pathname,
      type: headers["content-type"],
      origin: headers.origin,
      fields: Object.fromEntries(new URLSearchParams(request.postData())),
    });
    return route.fulfill({ status: writeStatus, body: "" });
  };
  await page.route(`${origin}/platform/reports`, posted);
  await page.route(`${origin}/platform/deletions`, posted);
  const shot = (label) =>
    page.screenshot({
      path: `${output}/inbox-${label}-${name}.png`,
      fullPage: true,
    });
  const button = (label) =>
    page.getByRole("button", { name: label, exact: true });
  const cases = page.locator(".office-platform .ui-data-table tbody tr");
  const request = page.locator(".platform-request");

  await page.goto(`${origin}/platform/reports`);
  await page.getByRole("heading", { name: "Complaints", level: 1 }).waitFor();
  // By its class: a sheet over the list hides the table from its role.
  const rows = page.locator(".office-platform .ui-data-table tbody tr");
  const open = (n) => rows.nth(n).getByRole("link").click();
  // One report beside the list, or over it where there is no room beside.
  const side = page.locator(".platform-report");
  const resolve = button("Resolve report");
  const choose = (label) =>
    page.getByRole("radio", { name: label, exact: true }).click();
  await page.getByRole("table", { name: "Complaints" }).waitFor();
  await rows.nth(1).waitFor();
  assert.equal(await rows.count(), 2);
  await noOverflow("reports");
  await shot("reports");
  await open(1);
  await side.getByText(reports[1].details).waitFor();
  assert.equal(await resolve.isDisabled(), true);
  await targetSize(resolve);
  await noOverflow("a report");
  await shot("report");
  await choose("Duplicate");
  held = { reports: [reports[0]], requests };
  await resolve.click();
  await page.getByText("Report resolved").waitFor();
  assert.deepEqual(writes.at(-1), {
    path: "/platform/reports",
    type: "application/x-www-form-urlencoded",
    origin,
    fields: { csrf: "csrf-token", report: reports[1].id, outcome: "duplicate" },
  });
  // The next report takes its place where both have room, else the list is back.
  if (page.viewportSize().width >= 1024)
    await side.getByText("And a second paragraph.").waitFor();
  else {
    await side.waitFor({ state: "detached" });
    await open(0);
  }
  await side.getByText("And a second paragraph.").waitFor();
  await rows.nth(1).waitFor({ state: "detached" });
  // Closed by someone else: what is open is read again.
  held = { reports, requests };
  writeStatus = 409;
  await choose("Action taken");
  await resolve.click();
  await page.getByText("Report already closed.").waitFor();
  await rows.nth(1).waitFor({ state: "attached" });
  writeStatus = 200;
  await page.goto(`${origin}/platform/reports`);
  await rows.nth(1).waitFor();
  await button("Next").click();
  await page.waitForURL(`${origin}/platform/reports?page=2`);
  await button("Previous").waitFor();
  await rows.first().getByText(reports[1].subject).waitFor();
  await button("Previous").click();
  await rows.nth(1).waitFor();

  // Resolving the last report of a later page leads back, not to an empty page.
  await page.goto(`${origin}/platform/reports`);
  await rows.nth(1).waitFor();
  await button("Next").click();
  await page.waitForURL(`${origin}/platform/reports?page=2`);
  await rows.nth(1).waitFor({ state: "detached" });
  await open(0);
  await side.getByText(reports[1].details).waitFor();
  await choose("Duplicate");
  held = { reports: [reports[0]], requests };
  more = false;
  await resolve.click();
  await page.getByText("Report resolved").waitFor();
  await side.waitFor({ state: "detached" });
  await rows.first().getByText(reports[0].subject).waitFor();
  assert.equal(await button("Previous").count(), 0);
  assert.equal(new URL(page.url()).searchParams.get("side"), null);
  assert.notEqual(new URL(page.url()).searchParams.get("page"), "2");
  assert.equal(await page.getByText("Report already closed.").count(), 0);
  held = { reports, requests };
  more = true;

  held = { reports: [], requests: [] };
  more = false;
  await page.goto(`${origin}/platform/reports`);
  await page.getByText("No open reports.").waitFor();
  await noOverflow("no reports");
  await shot("reports-empty");
  await page.goto(`${origin}/platform/deletions`);
  await page.getByText("No pending requests.").waitFor();
  readStatus = 500;
  await button("Refresh").click();
  await button("Try again").waitFor();
  assert.equal(await cases.count(), 0);
  await noOverflow("requests unread");
  await shot("requests-failed");
  readStatus = 200;
  held = { reports, requests };
  await button("Try again").click();
  await cases.first().waitFor();
  await page
    .getByRole("heading", { name: "Deletion requests", level: 1 })
    .waitFor();
  assert.equal(await cases.count(), 2);
  await cases.nth(1).getByText("Account still exists").waitFor();
  const fulfil = button("Mark fulfilled");
  await cases.nth(1).getByRole("link").click();
  await request.getByText("Account still exists").waitFor();
  assert.equal(await fulfil.count(), 0);
  await page.goto(`${origin}/platform/deletions`);
  await cases.first().getByRole("link").click();
  await request.getByRole("checkbox").waitFor();
  assert.equal(await fulfil.isDisabled(), true);
  await noOverflow("requests");
  await shot("requests");
  await request.getByRole("checkbox").click();
  await fulfil.click();
  await page.getByText("Marked fulfilled").waitFor();
  assert.deepEqual(writes.at(-1), {
    path: "/platform/deletions",
    type: "application/x-www-form-urlencoded",
    origin,
    fields: { csrf: "csrf-token", request: "1", done: "yes" },
  });
  assert.ok(reads.includes("reports:2"));
}
