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
  const cases = page.locator(".platform-case");

  await page.goto(`${origin}/platform/reports`);
  await page.getByRole("heading", { name: "Complaints", level: 1 }).waitFor();
  await cases.first().waitFor();
  assert.equal(await cases.count(), 2);
  const resolve = cases.nth(1).getByRole("button", { name: "Resolve report" });
  assert.equal(await resolve.isDisabled(), true);
  await noOverflow("reports");
  await targetSize(resolve);
  await shot("reports");
  await cases.nth(1).getByRole("combobox", { name: "Review outcome" }).click();
  await page.getByRole("option", { name: "Duplicate", exact: true }).click();
  held = { reports: [reports[0]], requests };
  await resolve.click();
  await page.getByText("Report resolved").waitFor();
  assert.deepEqual(writes.at(-1), {
    path: "/platform/reports",
    type: "application/x-www-form-urlencoded",
    origin,
    fields: { csrf: "csrf-token", report: reports[1].id, outcome: "duplicate" },
  });
  await cases.nth(1).waitFor({ state: "detached" });
  // Closed by someone else: what is open is read again.
  held = { reports, requests };
  writeStatus = 409;
  await cases.first().getByRole("combobox").click();
  await page.getByRole("option", { name: "Action taken", exact: true }).click();
  await cases.first().getByRole("button", { name: "Resolve report" }).click();
  await page.getByText("Report already closed.").waitFor();
  await cases.nth(1).waitFor();
  writeStatus = 200;
  await button("Next").click();
  await page.waitForURL(`${origin}/platform/reports?page=2`);
  await button("Previous").waitFor();
  await page.getByText(reports[1].details).waitFor();
  await button("Previous").click();
  await cases.nth(1).waitFor();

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
  assert.equal(
    await cases.nth(1).getByRole("button", { name: "Mark fulfilled" }).count(),
    0,
  );
  const fulfil = cases.first().getByRole("button", { name: "Mark fulfilled" });
  assert.equal(await fulfil.isDisabled(), true);
  await noOverflow("requests");
  await shot("requests");
  await cases.first().getByRole("checkbox").click();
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
