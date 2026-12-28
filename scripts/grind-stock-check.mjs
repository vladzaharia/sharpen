import assert from "node:assert/strict";
import { asSaid } from "./said.mjs";

/** The hollow as the pages say it. */
const cutWords = (ring) => ring.label.replace(/["″](?=$| )/, "″");

/** A refresh that fails keeps what was read, and says so with a way back. */
export async function checkUnreadRefresh(page, said, kept) {
  const unread = (route) =>
    route.fulfill({ status: 503, json: { error: "Unavailable." } });
  await page.route("**/api/dashboard**", unread);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  const notice = page.getByText(asSaid(said, true), { exact: true });
  await notice.waitFor();
  assert.ok(await kept.isVisible());
  // Across a desk the notice still reads as one line, not as two ends of a slope.
  const narrow = page.viewportSize();
  await page.setViewportSize({ width: 1440, height: 900 });
  const words = await notice.boundingBox();
  const way = await page
    .getByRole("button", { name: "Try again", exact: true })
    .boundingBox();
  assert.ok(
    Math.abs(words.y + words.height / 2 - (way.y + way.height / 2)) <
      way.height / 2,
    `${said} at 1440: words ${Math.round(words.y)}, Try again ${Math.round(way.y)}`,
  );
  await page.setViewportSize(narrow);
  await page.unroute("**/api/dashboard**", unread);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await notice.waitFor({ state: "hidden" });
}

/** Across a desk a page keeps the whole width that the side beside it leaves. */
export async function checkRoomBeside(page, name, open) {
  const before = page.viewportSize();
  for (const width of [1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open();
    const side = page.locator(".grind-rings-page__pane");
    await side.waitFor();
    const { room, used, tall } = await page.evaluate(() => {
      const main = document.querySelector(".shell-shell__main");
      const body = main.querySelector(".ui-frame__page");
      const style = getComputedStyle(body);
      const boxes = [...body.querySelectorAll("*")]
        .filter((element) => element.checkVisibility())
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.width > 0);
      return {
        room:
          body.clientWidth -
          Number.parseFloat(style.paddingInlineStart) -
          Number.parseFloat(style.paddingInlineEnd),
        used:
          Math.max(...boxes.map((box) => box.right)) -
          Math.min(...boxes.map((box) => box.left)),
        // A button's words stand beside each other, never letter under letter.
        tall: [...main.querySelectorAll("button, a.button")]
          .filter((button) => {
            const box = button.getBoundingClientRect();
            return box.width < 40 && box.height > 80;
          })
          .map((button) => button.textContent),
      };
    });
    if (process.env.SHARPEN_SCREENSHOTS)
      await page.screenshot({
        path: `${process.env.SHARPEN_SCREENSHOTS}/beside-${name}-${width}.png`,
      });
    assert.ok(
      used > room * 0.9,
      `${name} at ${width}: ${Math.round(used)} of ${Math.round(room)} px beside the side`,
    );
    assert.deepEqual(tall, [], `${name} at ${width}: squeezed buttons`);
    await page.keyboard.press("Escape");
    await side.waitFor({ state: "hidden" });
  }
  await page.setViewportSize(before);
}

/** Only synthetic dashboard data reaches this surface. No physical equipment is changed. */
export async function checkGrindStock({
  page,
  dashboard,
  url,
  by,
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
  const stock = by("list", "Rings on offer");
  const rows = stock.getByRole("listitem");
  await rows.nth(0).getByText("Empty", { exact: true }).waitFor();
  await rows.nth(1).getByText("Low, 0 pairs").waitFor();
  await checkUnreadRefresh(page, "Couldn’t load the hollows", stock);
  const open = (ring) =>
    stock.getByRole("button", { name: new RegExp(cutWords(ring)) }).first();
  const details = by("dialog", cutWords(empty));
  await checkRoomBeside(page, "hollows", () => open(low).click());
  await checkRingBeside({ page, by, stock, open, ring: low });
  await open(empty).press("Enter");
  await details.getByText(`of ${empty.cycle_capacity} cycles left`).waitFor();
  await by("button", "Set remaining", details).click();
  const adjust = by("dialog", "Set remaining");
  const number = adjust.getByRole("textbox", { name: "New count" });
  const set = by("button", "Set remaining", adjust);
  assert.equal(await number.inputValue(), "0");
  assert.ok(await set.isDisabled(), "Nothing changed, nothing to save");
  await number.fill(String(empty.cycle_capacity + 1));
  assert.equal(await number.getAttribute("aria-invalid"), "true");
  assert.ok(await set.isDisabled(), "More than the ring holds is not saved");
  assert.equal(writes.length, before);
  // A typed count is asked about before it is thrown away.
  await page.goBack();
  await by("button", "Discard", by("dialog", "Discard changes?")).click();
  await adjust.waitFor({ state: "hidden" });

  await by("button", "Ring history").click();
  const history = by("dialog", "Ring history");
  await history.getByText("28 pairs, 317 of 320 cycles").waitFor();
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "hidden" });
  await by("button", "Hollows on offer").click();
  const offer = by("dialog", "Hollows on offer");
  const folds = offer.locator("details");
  const extra = folds.first().locator("button[aria-pressed]").first();
  await folds.first().locator("summary").click();
  await extra.click();
  await folds.first().locator("summary").click();
  await folds.last().locator("summary").click();
  await folds.first().locator("summary").click();
  assert.equal(await extra.getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Escape");
  await offer.waitFor({ state: "hidden" });
  assert.equal(writes.length, before);

  const usage = by("dialog", "Record usage");
  const record = by("button", "Record usage", usage);
  const choose = () =>
    usage
      .getByRole("button", { name: cutWords(low), exact: true })
      .first()
      .click();
  const fill = async () => {
    await choose();
    await usage.getByRole("textbox", { name: "Pairs" }).fill("2");
    await usage.getByRole("textbox", { name: "Passes per blade" }).fill("6");
  };
  await by("button", "Record usage").click();
  await fill();
  await usage.getByText("24 cycles", { exact: true }).waitFor();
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
  const said = usage.getByRole("alert");
  await said.getByText(asSaid("This ring was replaced.")).waitFor();
  assert.equal(await record.count(), 0);
  assert.equal(writes.length, before + 1);
  assert.equal(writes.at(-1).generation, old);
  assert.equal(writes.at(-1).equipmentEpoch, dashboard.equipment.epoch);
  await by("button", "Refresh", usage).click();
  await usage.waitFor({ state: "hidden" });
  await rows.filter({ hasText: "Low" }).first().waitFor({ state: "hidden" });
  await rows.first().waitFor();

  await by("button", "Record usage").click();
  await fill();
  action((route) =>
    route.fulfill({
      status: 503,
      json: { error: "Still saving.", code: "still-saving" },
    }),
  );
  await record.press("Enter");
  // Read out: the refusal takes the focus, and the button to press again is next.
  await said.getByText(asSaid("The change is still saving.")).waitFor();
  await said.and(page.locator(":focus")).waitFor();
  const again = by("button", "Try again", usage);
  await page.keyboard.press("Tab");
  await again.and(page.locator(":focus")).waitFor();
  const attempt = writes.at(-1);
  assert.equal(attempt.generation, low.generation);
  assert.equal(attempt.hollow, low.id);
  action((route) => {
    low.cycles_used = 24;
    return route.fulfill({ json: { saved: true } });
  });
  await page.keyboard.press("Enter");
  await usage.waitFor({ state: "hidden" });
  assert.deepEqual(writes.at(-1), attempt);
  await open(low)
    .getByText(String(low.cycle_capacity - 24), { exact: true })
    .waitFor();

  // While it saves, a second press of the question's button does nothing.
  await open(low).click();
  await by("button", "Replace ring", by("dialog", cutWords(low))).click();
  const replace = by("dialog", "Replace this ring?");
  const held = Promise.withResolvers();
  action(async (route) => {
    await held.promise;
    return route.fulfill({
      status: 503,
      json: { error: "Still saving.", code: "still-saving" },
    });
  });
  const confirm = by("button", "Replace ring", replace);
  const sent = writes.length;
  await confirm.press("Enter");
  await confirm.and(page.locator('[aria-disabled="true"]:focus')).waitFor();
  await page.keyboard.press("Enter");
  // Not the mouse: in WebKit its press takes the focus off any button.
  await confirm.dispatchEvent("click");
  held.resolve();
  await replace
    .getByRole("alert")
    .getByText(asSaid("The change is still saving."))
    .waitFor();
  assert.equal(writes.length, sent + 1);
  // The refusal takes the focus, and the question's button can be pressed again.
  await replace.getByRole("alert").and(page.locator(":focus")).waitFor();
  await confirm.and(page.locator(":not([aria-disabled])")).waitFor();
  await by("button", "Keep ring", replace).click();
  await replace.waitFor({ state: "hidden" });
  // Keeping the ring goes back to its details.
  const kept = by("dialog", cutWords(low));
  await by("button", "Close", kept).click();
  await kept.waitFor({ state: "hidden" });

  const enabled = hollows.map((ring) => ring.enabled);
  for (const ring of hollows) ring.enabled = 0;
  await page.reload();
  await page.getByText("Nothing on offer", { exact: true }).waitFor();
  assert.ok(await by("button", "Record usage").isDisabled());
  assert.ok(await by("button", "Choose hollows").isEnabled());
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
  stocked.cycles_used = stocked.cycle_capacity;
  await page.goto(url("requests"));

  // A hollow on offer with an empty ring is opened by a new ring.
  await by("button", "Replace ring").first().click();
  const replace = by("dialog", "Replace this ring?");
  await by("button", "Keep ring", replace).click();
  await replace.waitFor({ state: "hidden" });
  assert.equal(writes.length, before);
  stocked.cycles_used = 0;
  const stock = structuredClone(dashboard.hollows);
  await page.reload();

  const search = by("searchbox", "Find a request");
  const actions = page.getByRole("button", { name: /^Actions for / });
  const actionsFor = (request) =>
    page.getByRole("button", {
      name: new RegExp(`^Actions for ${request.name},`),
    });
  await actions.first().waitFor();
  await checkUnreadRefresh(page, "Couldn’t load requests", actions.first());
  await checkRoomBeside(page, "requests", () =>
    by("button", `Offer ${cutWords(selected)}`)
      .first()
      .click(),
  );
  await search.fill("skills class");
  await actionsFor(last).waitFor({ state: "hidden" });
  assert.equal(await actions.count(), 1);
  await search.fill("3/8″");
  await actions.nth(1).waitFor();
  assert.equal(await actions.count(), 2);
  await by("group", "Hollow")
    .getByRole("button", { name: new RegExp(`^${cutWords(stocked)} `) })
    .click();
  await page.getByText("No requests match", { exact: true }).waitFor();
  await by("button", "Clear filters").click();
  assert.equal(await actions.count(), 3);
  await search.fill(first.name);
  const decide = async (request, choice) => {
    await actionsFor(request).click();
    await by("menuitem", choice).click();
  };
  await decide(first, "Mark done");
  const confirm = by("dialog", `Mark ${first.name}’s request done?`);
  await confirm.getByText(first.note).waitFor();
  await confirm
    .getByText(asSaid(`${cutWords(selected)} stays unavailable for booking.`))
    .waitFor();
  await page.goBack();
  await confirm.waitFor({ state: "hidden" });
  await page.goForward();
  await actionsFor(first).waitFor();
  assert.equal(await confirm.count(), 0);
  assert.equal(await search.inputValue(), first.name);
  assert.equal(writes.length, before);
  await decide(first, "Mark done");
  const previous = first.created_at;
  action((route) => {
    first.note = "Before warmup";
    first.created_at++;
    return route.fulfill({
      status: 400,
      json: { error: "The request changed.", field: "expectedCreatedAt" },
    });
  });
  await by("button", "Mark done", confirm).click();
  await confirm
    .getByRole("alert")
    .getByText(asSaid("This request was updated or closed."))
    .waitFor();
  assert.equal(await by("button", "Mark done", confirm).count(), 0);
  assert.equal(writes.at(-1).expectedCreatedAt, previous);
  await by("button", "Refresh", confirm).click();
  await confirm.waitFor({ state: "hidden" });
  await page
    .getByText("Before warmup")
    .filter({ visible: true })
    .first()
    .waitFor();
  assert.equal(writes.length, before + 1);
  // The list was read again where it stands: the search stays, and focus is on what opened.
  await actionsFor(first).and(page.locator(":focus")).waitFor();
  assert.equal(await search.inputValue(), first.name);
  await search.fill("");
  await decide(last, "Mark done");
  const other = by("dialog", `Mark ${last.name}’s request done?`);
  await other.waitFor();
  assert.equal(await other.getByText(/unavailable/).count(), 0);
  await by("button", "Keep it", other).click();
  await other.waitFor({ state: "hidden" });
  await decide(first, "Dismiss");
  const asking = `Dismiss ${first.name}’s request`;
  const dismiss = by("dialog", asking).or(by("region", asking));
  await dismiss.getByText(first.note).waitFor();
  await dismiss.getByText(asSaid(`${first.name} reads this.`)).waitFor();
  action((route) => {
    dashboard.requests = dashboard.requests.filter(
      (request) => request !== first,
    );
    return route.fulfill({ json: { saved: true } });
  });
  await by("button", "Dismiss", dismiss).click();
  await dismiss.waitFor({ state: "hidden" });
  await actionsFor(first).waitFor({ state: "hidden" });
  assert.equal(writes.length, before + 2);
  assert.equal(writes.at(-1).expectedCreatedAt, first.created_at);
  assert.equal(writes.at(-1).outcome, "dismissed");
  assert.deepEqual(dashboard.hollows, stock);

  // One press answers everyone waiting for a hollow, each through their own answer.
  const pair = [1, 2].map((n) => ({
    ...last,
    user_id: `${last.user_id.slice(0, -1)}${n}`,
    name: `Wu ${n}`,
    created_at: last.created_at + n,
  }));
  dashboard.requests = [...pair];
  await page.reload();
  await by("button", "Tell 2 players").click();
  const all = by("dialog", "Tell 2 players?");
  await all
    .getByText(asSaid("2 players get a message that it is done."))
    .waitFor();
  action((route) => {
    dashboard.requests = [];
    return route.fulfill({ json: { saved: true, applied: 2 } });
  });
  const sentBefore = writes.length;
  await by("button", "Tell 2 players", all).dblclick();
  await all.waitFor({ state: "hidden" });
  // A second press before the first answer carries the same request.
  assert.equal(
    new Set(writes.slice(sentBefore).map((write) => write.requestId)).size,
    1,
  );
  assert.deepEqual(
    writes.at(-1).asked,
    pair.map((request) => ({
      userId: request.user_id,
      createdAt: request.created_at,
    })),
  );
}

/** A ring stands beside the hollows by its address: the page keeps its element and its place,
 * a reload brings both back, and Back, Close and Escape each take the ring away. */
async function checkRingBeside({ page, by, stock, open, ring }) {
  const size = page.viewportSize();
  const name = cutWords(ring);
  const details = by("dialog", name).or(by("region", name));
  const side = () => new URL(page.url()).searchParams.get("side");
  for (const [width, height] of [
    [1440, 520],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await open(ring).waitFor();
    const list = await stock.elementHandle();
    await page.evaluate(() => scrollTo(0, 60));
    const place = await page.evaluate(() => scrollY);
    const press = async () => {
      // Pressed where it is, so that nothing but the app could scroll.
      await open(ring).dispatchEvent("click");
      await details.waitFor();
      assert.equal(side(), `ring/${ring.id}`);
    };
    await press();
    assert.ok(await list.evaluate((node) => node.isConnected));
    assert.equal(await page.evaluate(() => scrollY), place);
    await page.reload();
    await details.waitFor();
    await by("button", "Close", details).click();
    await details.waitFor({ state: "hidden" });
    await press();
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    await press();
    await page.goBack();
    await details.waitFor({ state: "hidden" });
    assert.equal(side(), null);
  }
  await page.setViewportSize(size);
}
