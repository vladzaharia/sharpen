import assert from "node:assert/strict";

/** Only synthetic dashboard data reaches this surface. No physical equipment is changed. */
export async function checkGrindStock({
  page,
  dashboard,
  url,
  by,
  field,
  writes,
  action,
}) {
  const { hollows } = dashboard;
  const empty = hollows.find((h) => h.id === "radius-5_8");
  const low = hollows.find((h) => h.id === "fire-3_8");
  empty.cycles_used = empty.cycle_capacity;
  low.cycles_used = low.cycle_capacity - 1;
  dashboard.ringHistory = [
    {
      hollow_id: low.id,
      ring_uses: 28,
      cycles_used: 317,
      cycle_capacity: 320,
      replaced_at: Date.parse("2029-12-10T22:00:00Z"),
    },
  ];
  const before = writes.length;
  await page.goto(url("hollows"));
  const rows = by("list", "Rings").getByRole("listitem");
  await rows.nth(0).getByText("Empty").waitFor();
  await rows.nth(1).getByText("Low").waitFor();
  await rows.nth(1).getByText("≈ 0 pairs").waitFor();
  const details = by("dialog", "Ring details");
  await rows
    .first()
    .getByRole("button", { name: /ring details/ })
    .press("Enter");
  await details.getByText(`0 of ${empty.cycle_capacity}`).waitFor();
  await details.getByText(String(empty.reserved), { exact: true }).waitFor();
  await by("button", "Set remaining", details).click();
  const adjust = by("dialog", "Set remaining");
  const number = field("remaining", adjust);
  assert.equal(await number.inputValue(), "0");
  await number.fill(String(empty.cycle_capacity + 1));
  await by("button", "Set remaining", adjust).click();
  assert.ok(await number.evaluate((el) => el.validity.rangeOverflow));
  assert.equal(writes.length, before);
  await page.goBack();
  await adjust.waitFor({ state: "hidden" });

  await by("button", "Ring history").click();
  const history = by("dialog", "Ring history");
  await history.getByText("317 / 320").waitFor();
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "hidden" });
  await by("button", "Manage availability").click();
  const stock = by("dialog", "Manage availability");
  const toggles = stock.locator("details");
  const extra = toggles.first().getByRole("checkbox").first();
  await toggles.first().locator("summary").click();
  await extra.check();
  await toggles.first().locator("summary").click();
  await toggles.last().locator("summary").click();
  await toggles.first().locator("summary").click();
  assert.ok(await extra.isChecked());
  await page.keyboard.press("Escape");
  await stock.waitFor({ state: "hidden" });
  assert.equal(writes.length, before);

  const usage = by("dialog", "Completed pairs");
  const record = by("button", "Record usage", usage);
  await by("button", "Record usage").click();
  await by("combobox", "Hollow", usage).click();
  await by("option", low.label).click();
  await field("uses", usage).fill("2");
  await field("cyclesPerBlade", usage).fill("6");
  await usage.getByText("24 cycles").waitFor();
  const old = low.generation;
  action((route) => {
    low.generation++;
    low.cycles_used = 0;
    return route.fulfill({
      status: 400,
      json: { error: "This ring was replaced.", field: "generation" },
    });
  });
  await record.click();
  const refused = by("dialog", "Record usage");
  await refused.getByText("This ring was replaced.").waitFor();
  assert.equal(await by("button", "Record usage", refused).count(), 0);
  assert.equal(writes.length, before + 1);
  assert.equal(writes.at(-1).generation, old);
  assert.equal(writes.at(-1).equipmentEpoch, dashboard.equipment.epoch);
  await by("button", "Refresh Hollows", refused).click();
  await refused.waitFor({ state: "hidden" });
  await rows.nth(1).getByText("Low").waitFor({ state: "hidden" });
  await rows.first().waitFor();

  await by("button", "Record usage").click();
  await by("combobox", "Hollow", usage).click();
  await by("option", low.label).click();
  await field("uses", usage).fill("2");
  await field("cyclesPerBlade", usage).fill("6");
  action((route) =>
    route.fulfill({ status: 503, json: { error: "Still saving." } }),
  );
  await record.click();
  await usage.getByText("Still saving.").waitFor();
  const attempt = writes.at(-1);
  assert.equal(attempt.generation, low.generation);
  assert.equal(attempt.hollow, low.id);
  action((route) => {
    low.cycles_used = 24;
    return route.fulfill({ json: { saved: true } });
  });
  await record.click();
  await usage.waitFor({ state: "hidden" });
  assert.deepEqual(writes.at(-1), attempt);
  await rows
    .filter({ hasText: low.label })
    .getByText(`${low.cycle_capacity - 24} cycles`)
    .waitFor();
  const enabled = hollows.map((ring) => ring.enabled);
  for (const ring of hollows) ring.enabled = 0;
  await page.reload();
  await page.getByText("No active rings.").waitFor();
  assert.ok(await by("button", "Record usage").isDisabled());
  assert.ok(await by("button", "Manage availability").isEnabled());
  hollows.forEach((ring, index) => {
    ring.enabled = enabled[index];
  });
  await checkRequests({ page, dashboard, url, by, writes, action });
}

async function checkRequests({ page, dashboard, url, by, writes, action }) {
  const before = writes.length;
  const [first, , last] = dashboard.requests;
  const selected = dashboard.hollows.find(
    (ring) => ring.id === first.hollow_id,
  );
  const stocked = dashboard.hollows.find((ring) => ring.id === last.hollow_id);
  selected.enabled = 0;
  stocked.enabled = 1;
  stocked.cycles_used = 0;
  const stock = structuredClone(dashboard.hollows);
  await page.goto(url("requests"));
  const list = by("list", "Requests");
  const search = by("searchbox", "Find request");
  await by("region", "By hollow").getByText("2 requests").waitFor();
  await search.fill("skills class");
  await page.getByText("1 request", { exact: true }).waitFor();
  assert.equal(await list.getByRole("listitem").count(), 1);
  await search.fill("3/8″");
  assert.equal(await list.getByRole("listitem").count(), 2);
  await by("combobox", "Hollow").click();
  await by("option", stocked.label).click();
  await by("button", "Clear filter").click();
  assert.equal(await list.getByRole("listitem").count(), 3);
  await search.fill(first.name);
  await by("button", first.name, list).press("Enter");
  const confirm = by("dialog", "Mark fulfilled?");
  await confirm.getByText(first.note).waitFor();
  await confirm
    .getByText("This hollow stays unavailable for booking.")
    .waitFor();
  await page.goBack();
  await confirm.waitFor({ state: "hidden" });
  await page.goForward();
  await list.waitFor();
  assert.equal(await confirm.count(), 0);
  assert.equal(await search.inputValue(), first.name);
  assert.equal(writes.length, before);
  await by("button", first.name, list).click();
  const previous = first.created_at;
  action((route) => {
    first.note = "Before warmup";
    first.created_at++;
    return route.fulfill({
      status: 400,
      json: { error: "The request changed.", field: "expectedCreatedAt" },
    });
  });
  await by("button", "Mark fulfilled", confirm).click();
  const stale = by("dialog", "Request changed");
  await stale.waitFor();
  assert.equal(await by("button", "Mark fulfilled", stale).count(), 0);
  assert.equal(writes.at(-1).expectedCreatedAt, previous);
  await by("button", "Refresh requests", stale).click();
  await list.getByText("Before warmup").waitFor();
  assert.equal(writes.length, before + 1);
  // The list was read again where it stands: the search stays, and focus is on what opened.
  await by("button", first.name, list).and(page.locator(":focus")).waitFor();
  assert.equal(await search.inputValue(), first.name);
  await search.fill("");
  await by("button", last.name, list).click();
  await confirm.getByText("Available now").waitFor();
  assert.equal(await confirm.getByText(/unavailable/).count(), 0);
  await by("button", "Cancel", confirm).click();
  await confirm.waitFor({ state: "hidden" });
  await by("button", `${first.name} request actions`).click();
  await by("menuitem", "Dismiss").click();
  const dismiss = by("dialog", "Dismiss request?");
  await dismiss.getByText(first.note).waitFor();
  await dismiss
    .getByText(`Notify ${first.name} that their request was dismissed.`)
    .waitFor();
  action((route) => {
    dashboard.requests = dashboard.requests.filter(
      (request) => request !== first,
    );
    return route.fulfill({ json: { saved: true } });
  });
  await by("button", "Dismiss", dismiss).click();
  await dismiss.waitFor({ state: "hidden" });
  await by("button", first.name, list).waitFor({ state: "hidden" });
  assert.equal(writes.length, before + 2);
  assert.equal(writes.at(-1).expectedCreatedAt, first.created_at);
  assert.equal(writes.at(-1).outcome, "dismissed");
  assert.deepEqual(dashboard.hollows, stock);
}
