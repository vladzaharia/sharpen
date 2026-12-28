import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicUrl } from "../src/hosts.ts";
import { labelSvg } from "../src/labels.ts";
import { checkRoomBeside } from "./grind-stock-check.mjs";
import { asSaid } from "./said.mjs";

// Both the person and the printed name can change in a second tab. Check that
// an old detail, preview, or confirmation can never authorize the next output.
export async function checkGrindLabels({ page, origin, guild, url, by }) {
  const csrf = "fixture-csrf";
  const person = {
    discord_id: "100000000000000093",
    discord_name: "Dolo",
    name: "Germaine",
    person: { name: "Germaine", number: "00" },
    team_name: "Blue Ice",
    team: null,
    registered_at: 1,
    codes: [],
  };
  const codes = ["0123456789AB", "9876543210AB", "9876543210AC"];
  const revision = (row) =>
    createHash("sha256").update(JSON.stringify(row)).digest("hex");
  const writes = [];
  const queries = [];
  let rows = [];
  let holdDetails;
  let holdFree;
  let holdImage;
  let imageFailure;
  const labels =
    /\/api\/(?:labels|label-details|profile-label|profile-action|profiles|profile)\?/;
  const serve = async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    const q = target.searchParams;
    const ok = (json) => route.fulfill({ json });
    const fail = (status, error) => route.fulfill({ status, json: { error } });
    if (target.pathname === "/api/profile") {
      if (!q.has("id")) return route.fallback();
      return ok({ guildId: guild, csrf, profile: person });
    }
    if (target.pathname === "/api/profiles")
      return ok({ profiles: [person], total: 1 });
    if (target.pathname === "/api/labels") {
      queries.push(Object.fromEntries(q));
      if (holdFree && q.get("state") === "unassigned") await holdFree.promise;
      const list = rows.filter(
        (row) =>
          (!q.has("q") || row.player_name?.includes(q.get("q"))) &&
          (!q.has("batch") || row.batch_id === q.get("batch")) &&
          (!q.has("state") || row.profile_id),
      );
      return ok({
        csrf,
        timeZone: "America/Los_Angeles",
        labels: list,
        total: list.length,
        batches: rows.length
          ? [
              {
                batch_id: "winter",
                created_at: 1893628800000,
                count: rows.length,
              },
            ]
          : [],
      });
    }
    if (target.pathname === "/api/profile-action") {
      const change = request.postDataJSON();
      writes.push(change);
      if (change.action === "label-create") {
        if (writes.length === 1)
          return fail(503, "Try creating the batch again.");
        rows = codes.map((code, index) => ({
          code,
          id: code,
          label: "Skates",
          batch_id: "winter",
          created_at: 1893628800000,
          revoked_at: index === 2 ? 1893628900000 : null,
          profile_id: index === 0 ? person.discord_id : null,
          player_number: index === 0 ? person.person.number : null,
          player_name: index === 0 ? person.person.name : null,
        }));
        return ok({ saved: true, batchId: "winter" });
      }
      const row = rows.find((item) => item.code === change.code);
      if (change.expectedLabelRevision !== revision(row))
        return fail(412, "This label changed.");
      if (change.action === "label-assign")
        Object.assign(row, {
          profile_id: change.profileId,
          label: change.label,
        });
      else if (change.action === "label-revoke") row.revoked_at = 1893628900000;
      else throw new Error("Unexpected label action");
      return ok({ saved: true });
    }
    const row = rows.find((item) => item.code === q.get("code"));
    if (!row || row.revoked_at) return fail(400, "Label unavailable.");
    const profile = row.profile_id ? { ...person, codes: [row] } : null;
    if (target.pathname === "/api/label-details") {
      if (holdDetails) await holdDetails.promise;
      return ok({
        guildId: guild,
        csrf,
        label: row,
        profile,
        revision: revision(row),
      });
    }
    if (holdImage) await holdImage.promise;
    if (request.headers()["if-match"] !== `"${revision(row)}"`)
      return fail(412, "This label changed.");
    if (imageFailure)
      return fail(imageFailure === "Access denied." ? 403 : 503, imageFailure);
    return route.fulfill({
      contentType: "image/svg+xml",
      body: labelSvg(
        profile,
        row.code,
        q.get("variant"),
        undefined,
        undefined,
        Number(q.get("size")),
        row.label,
        q.get("theme") ?? "dark",
      ),
    });
  };
  await page.route(labels, serve);
  try {
    await page.goto(url("labels"));
    await page.getByText("No labels yet", { exact: true }).waitFor();
    await page.evaluate(() => {
      window.printed = [];
      window.print = () => {
        window.printed.push(
          Array.from(document.querySelectorAll(".print-sheet img"), (image) => [
            image.alt,
            image.style.height,
          ]),
        );
        window.dispatchEvent(new Event("afterprint"));
      };
    });
    const create = by("button", "Add batch");
    await create.click();
    const batch = by("dialog", "Add batch");
    await batch.waitFor();
    await page.goBack();
    await batch.waitFor({ state: "hidden" });
    await create.click();
    const count = by("textbox", "Labels", batch);
    const submit = by("button", "Create batch", batch);
    await count.fill("201");
    assert.equal(await submit.isDisabled(), true);
    await count.press("Enter");
    assert.equal(writes.length, 0);
    await count.fill("3");
    await submit.click();
    await batch.getByText(asSaid("Try creating the batch again.")).waitFor();
    assert.equal(await count.inputValue(), "3");
    await by("button", "Try again", batch).click();
    await page.waitForURL((u) => u.searchParams.get("batch") === "winter");
    assert.equal(writes.length, 2);
    assert.equal(writes[1].requestId, writes[0].requestId);
    assert.equal(writes[1].count, 3);

    const player = by("link", `Germaine, #00, ${codes[0]}`);
    const spare = by("link", `Unassigned, ${codes[1]}`);
    await player.waitFor();
    await spare.waitFor();
    assert.equal(
      await page.getByRole("link", { name: new RegExp(codes[2]) }).count(),
      0,
    );
    const find = by("searchbox", "Find a label");
    await find.fill("Germaine");
    await page.getByRole("button", { name: /^Assigned/ }).click();
    await page.waitForURL(
      (u) =>
        u.searchParams.get("q") === "Germaine" &&
        u.searchParams.get("state") === "assigned",
    );
    await player.waitFor();
    assert.equal(await spare.count(), 0);
    await by("button", "Print batch").click();
    const sheet = by("dialog", "Print batch");
    await by("button", "Print", sheet).click();
    await page.waitForFunction(() => window.printed.length === 1);
    assert.deepEqual(queries.at(-1), { guild, batch: "winter" });
    assert.deepEqual(
      await page.evaluate(() => window.printed[0]),
      codes.slice(0, 2).map((code) => [`Skate label ${code}`, "31.75mm"]),
    );
    await page
      .locator(".print-sheet img")
      .first()
      .waitFor({ state: "detached" });

    // The pane is named after its player, so it is found by the code it holds.
    const editor = (code) =>
      page.getByRole("dialog").filter({
        has: page.locator(".grind-labels-page__code code", { hasText: code }),
      });
    await checkRoomBeside(page, "labels", () => player.click());
    const dialog = editor(codes[0]);
    const image = by("img", "Skate label preview", dialog);
    const print = by("button", "Print label", dialog);
    const download = by("button", "Download SVG", dialog);
    const stale = dialog.getByText(asSaid("Somebody else changed this label."));
    const name = by("textbox", "Label name", dialog);
    await player.focus();
    await page.keyboard.press("Enter");
    await image.waitFor();
    assert.ok(await by("radio", "Team logo", dialog).isDisabled());
    holdImage = Promise.withResolvers();
    await by("radio", "Player", dialog).click();
    await image.waitFor({ state: "hidden" });
    assert.ok(await print.isDisabled());
    assert.ok(await download.isDisabled());
    imageFailure = "Preview unavailable.";
    holdImage.resolve();
    holdImage = undefined;
    await dialog.getByText("Couldn’t draw the sticker.").waitFor();
    assert.ok(await print.isDisabled());
    imageFailure = undefined;
    await by("button", "Try again", dialog).click();
    await image.waitFor();
    await by("radio", "1½″", dialog).click();
    await by("textbox", "Copies", dialog).fill("2");
    await image.waitFor();
    imageFailure = "Unable to print.";
    await print.click();
    await dialog.getByText(asSaid("Couldn’t print the label.")).waitFor();
    assert.equal(await page.evaluate(() => window.printed.length), 1);
    imageFailure = undefined;
    await by("button", "Try again", dialog).click();
    await page.waitForFunction(() => window.printed.length === 2);
    assert.deepEqual(
      await page.evaluate(() => window.printed[1]),
      Array(2).fill([`Skate label ${codes[0]}`, "38.1mm"]),
    );
    rows[0].label = "Other skates";
    await download.click();
    await stale.waitFor();
    assert.equal(await print.count(), 0);
    assert.equal(await download.count(), 0);
    await by("button", "Refresh", dialog).click();
    await stale.waitFor({ state: "hidden" });
    await image.waitFor();
    assert.equal(await name.inputValue(), "Other skates");

    const reviewed = revision(rows[0]);
    await name.fill("Away skates");
    assert.equal(await print.count(), 0);
    assert.equal(await download.count(), 0);
    rows[0].label = "Home skates";
    await by("button", "Save label", dialog).click();
    await stale.waitFor();
    assert.equal(writes.at(-1).expectedLabelRevision, reviewed);
    assert.equal(writes.at(-1).expectedProfileId, person.discord_id);
    assert.equal(rows[0].label, "Home skates");
    // Undo drops what was typed, not the news that the label has changed.
    await by("button", "Undo", dialog).click();
    assert.equal(await name.inputValue(), "Other skates");
    assert.ok(await stale.isVisible());
    await by("button", "Refresh", dialog).click();
    await stale.waitFor({ state: "hidden" });
    await image.waitFor();
    await by("button", "Label actions", dialog).click();
    await by("menuitem", "Revoke code").click();
    const revoke = by("dialog", "Revoke label code?");
    await revoke.getByText(person.person.name).waitFor();
    await revoke.getByText(codes[0]).waitFor();
    await revoke
      .getByText(asSaid("Printed labels with this code will stop working."))
      .waitFor();
    rows[0].label = "New label";
    await by("button", "Revoke code", revoke).click();
    await stale.waitFor();
    assert.equal(rows[0].revoked_at, null);
    await revoke.waitFor({ state: "hidden" });
    await by("button", "Close", dialog).click();
    await player.waitFor();
    assert.equal(await find.inputValue(), "Germaine");
    assert.equal(new URL(page.url()).searchParams.get("batch"), "winter");

    holdDetails = Promise.withResolvers();
    await player.click();
    const opening = by("dialog", "Label");
    await opening.waitFor();
    assert.equal(await opening.getByText(person.person.name).count(), 0);
    assert.equal(await image.count(), 0);
    holdDetails.resolve();
    holdDetails = undefined;
    await image.waitFor();
    // Back cannot leave a label whose print is being read, so the print that
    // arrives is for the code still on the screen.
    holdImage = Promise.withResolvers();
    const started = page.waitForRequest(
      (request) => new URL(request.url()).pathname === "/api/profile-label",
    );
    await print.click();
    await started;
    await page.goBack();
    await dialog.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("code"), codes[0]);
    holdImage.resolve();
    holdImage = undefined;
    await page.waitForFunction(() => window.printed.length === 3);
    await page
      .locator(".print-sheet img")
      .first()
      .waitFor({ state: "detached" });
    await page.goBack();
    await player.waitFor();
    await page.getByRole("button", { name: /^All( \d+)?$/ }).click();
    await find.fill("");
    await spare.click();
    const unassigned = editor(codes[1]);
    await by("img", "Skate label preview", unassigned).waitFor();
    assert.ok(await by("radio", "Player", unassigned).isDisabled());
    await by("searchbox", "Player", unassigned).fill("00");
    await unassigned.getByRole("button", { name: /Germaine/ }).click();
    await by("button", "Save label", unassigned).click();
    await by("button", "Print label", unassigned).waitFor();
    assert.equal(writes.at(-1).expectedProfileId, null);
    assert.equal(writes.at(-1).profileId, person.discord_id);
    await by("button", "Clear", unassigned).click();
    await by("button", "Save label", unassigned).click();
    await by("button", "Print label", unassigned).waitFor();
    assert.equal(writes.at(-1).expectedProfileId, person.discord_id);
    assert.equal(writes.at(-1).profileId, null);
    assert.equal(writes.at(-1).code, codes[1]);
    assert.equal(await page.evaluate(() => window.printed.length), 3);
    await page.goBack();
    await player.click();
    await image.waitFor();
    imageFailure = "Access denied.";
    await download.click();
    const lost = by("dialog", "Label");
    await lost
      .getByText(asSaid("You can’t change labels here any more."))
      .waitFor();
    assert.equal(await image.count(), 0);
    assert.equal(
      await page.getByRole("dialog").getByText(person.person.name).count(),
      0,
    );
    assert.equal(await print.count(), 0);
    await by("button", "Close", lost).click();
    await player.waitFor();

    imageFailure = undefined;
    // A profile link with an unused sticker suggests the intended person.
    // Neither the link nor closing the unsaved editor writes an assignment.
    const before = writes.length;
    await page.goto(url("labels", { id: person.discord_id, code: codes[1] }));
    await unassigned
      .locator(".grind-labels-page__owner")
      .getByText(person.person.name)
      .waitFor();
    await by("button", "Save label", unassigned).waitFor();
    assert.equal(await by("button", "Print label", unassigned).count(), 0);
    await by("button", "Close", unassigned).click();
    await unassigned.waitFor({ state: "hidden" });
    // Closing leaves that person's own labels, with the way to everyone's.
    await by("link", "Show everyone").waitFor();
    // Leaving while the next free label is looked for stays left.
    // With a search, this page holds no read of its own of the free ones.
    await page.goto(url("labels", { id: person.discord_id, q: "Wu" }));
    await by("link", "Show everyone").waitFor();
    holdFree = Promise.withResolvers();
    const answered = page.waitForResponse((response) =>
      response.url().includes("state=unassigned"),
    );
    const sought = page.waitForRequest((request) =>
      request.url().includes("state=unassigned"),
    );
    await by("button", "Add label").click();
    await sought;
    await by("link", "Show everyone").click();
    await spare.waitFor();
    holdFree.resolve();
    holdFree = undefined;
    await (await answered).finished();
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    assert.equal(new URL(page.url()).searchParams.has("code"), false);
    await page.goBack();
    await by("link", "Show everyone").waitFor();
    assert.equal(writes.length, before);
    assert.equal(new URL(page.url()).searchParams.has("code"), false);
    await by("link", "Show everyone").click();
    await spare.waitFor();
    assert.equal(new URL(page.url()).searchParams.has("id"), false);

    // A pending filter belongs to the list and outlasts whatever opens over it.
    await page.clock.install({ time: new Date("2030-01-02T00:00:00Z") });
    for (const [path, trigger, name, role = "dialog"] of [
      [url("labels"), by("button", "Everything"), "Everything", "navigation"],
      [
        url("labels"),
        page.getByRole("button", { name: /^My account/ }),
        "My account",
      ],
      [url("labels"), by("button", "Grind, switch app"), "Switch apps"],
      // Front Office lists its Sharpening pages in Everything; it has no sheet of their own.
      [
        publicUrl(`/labels?guild=${guild}`, origin),
        by("button", "Everything"),
        "Everything",
        "navigation",
      ],
    ]) {
      await page.goto(path);
      const unassignedCode = page.getByText(codes[1], { exact: true });
      await unassignedCode.waitFor();
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 60_000));
      const menu = by(role, name);
      try {
        await find.fill("Germaine");
        await trigger.click();
        await menu.waitFor();
        if (name === "My account") {
          const posts = by("link", "Session posts", menu);
          assert.equal(
            new URL(await posts.getAttribute("href"), page.url()).href,
            new URL(
              publicUrl(
                `/settings/sharpening?guild=${guild}&part=posts`,
                origin,
              ),
              origin,
            ).href,
          );
        }
        await page.clock.runFor(300);
        // The list may take its filter meanwhile; what opened over it stays.
        assert.ok(await menu.isVisible());
      } finally {
        await page.clock.resume();
      }
      await page.goBack();
      await menu.waitFor({ state: "hidden" });
      // One Back shut it: the list is still here, with its filter.
      await page.waitForURL(
        (target) => target.searchParams.get("q") === "Germaine",
      );
      assert.ok(new URL(page.url()).pathname.endsWith("/labels"));
      await page.getByText(codes[0], { exact: true }).waitFor();
      assert.equal(await unassignedCode.count(), 0);
    }
  } finally {
    holdDetails?.resolve();
    holdImage?.resolve();
    await page.unroute(labels, serve);
  }
}
