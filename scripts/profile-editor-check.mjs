import assert from "node:assert/strict";
import { assertLayerFits, assertStyleOrder } from "./browser-media.mjs";

/** The signed-in viewer, person being edited and read grants can all change independently. */
export async function checkProfileEditors({
  page,
  origin,
  guildId,
  profile,
  jordan,
  loadedRing,
  hollows,
  team,
  screenshot,
}) {
  const profilePath = `${origin}/api/profile?*`;
  const phonePath = `${origin}/api/person-phone?*`;
  const writePath = `${origin}/api/profile-action?*`;
  const target = structuredClone(jordan);
  assert.notEqual(target.person.id, profile.person.id);
  target.person.number = "00";
  target.current_hollow = "radius-1_2";
  target.preferred_hollow = "radius-5_8";
  target.history = profile.history;
  // The roster of the session is read from the shared player: both know of one booking.
  const booked = jordan.reservations;
  jordan.reservations = profile.reservations;
  target.reservations = profile.reservations;
  // The session's list has to hold the same booking, or the pair asks for the latest one.
  const booked = jordan.reservations;
  jordan.reservations = target.reservations;
  const viewer = structuredClone(profile);
  const operator = true;
  let manager = true;
  let teamOn = true;
  const requests = [];
  const writes = [];
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const finished = Promise.withResolvers();
  let delay = false;
  const read = (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (id) assert.equal(id, target.discord_id);
    return route.fulfill({
      json: {
        now: target.reservations[0].starts_at - 60,
        profile: id ? target : viewer,
        manager,
        operator,
        administrator: false,
        scheduler: false,
        settings: manager || operator,
        enabledModules: teamOn ? ["sharpening", "team"] : ["sharpening"],
        timeZone: "America/Los_Angeles",
        guildId,
        csrf: "fixture-csrf",
        teams: [team],
        hollows,
        equipment: { epoch: 0, cyclesPerBlade: 6, rings: [loadedRing] },
        events: [],
      },
    });
  };
  const phone = async (route) => {
    const url = new URL(route.request().url());
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.equal(url.searchParams.get("person"), target.person.id);
    requests.push(url);
    if (delay) {
      started.resolve();
      await release.promise;
      try {
        return await route.fulfill({
          json: { edit: true, phone: "+14155550110" },
        });
      } finally {
        finished.resolve();
      }
    }
    return route.fulfill({ json: { edit: true, phone: "+14155550132" } });
  };
  const save = async (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (body.action === "profile-save") {
      if (writes.length === 1)
        return route.fulfill({
          status: 400,
          json: { error: "Could not save the profile." },
        });
      target.person.number = body.number;
      return route.fulfill({ json: { saved: true } });
    }
    assert.equal(body.action, "phone-save");
    return route.fulfill({
      status: 400,
      json: { error: "They asked us not to keep a number" },
    });
  };
  const button = (where, name) =>
    where.getByRole("button", { name, exact: true });
  // Below a wide screen the person stands over the list, and each step stands where the person stood.
  const panel = (name) => page.getByRole("dialog", { name, exact: true });
  const identity = panel(target.person.name);
  const contact = panel(`${target.person.name}'s phone`);
  const input = contact.getByLabel("Phone", { exact: true });
  const work = button(identity, "Sharpen");
  const edit = button(identity, "Edit profile");
  const editPhone = button(identity, "Phone");
  const refresh = async () => {
    const own = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/profile" && !url.searchParams.has("id");
    });
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await own;
  };
  await page.route(profilePath, read);
  await page.route(phonePath, phone);
  await page.route(writePath, save);
  try {
    await page.goto(
      `${origin}/profile?guild=${guildId}&id=${target.discord_id}`,
    );
    await identity.getByRole("heading", { name: target.person.name }).waitFor();
    await work.waitFor();
    await assertStyleOrder(page, "screens");
    await editPhone.waitFor();
    await edit.click();
    const dialog = panel(`Edit ${target.person.name}`);
    const number = dialog.getByLabel("Jersey number", { exact: true });
    assert.equal(await number.inputValue(), "00");
    assert.equal(await dialog.locator("input[type=tel]").count(), 0);
    assert.equal(requests.length, 0);
    assert.ok(await button(dialog, "Save").isDisabled());
    await number.fill("0");
    await button(dialog, "Save").click();
    await dialog.getByText("Could not save the profile.").waitFor();
    assert.equal(await number.inputValue(), "0");
    await button(dialog, "Save").click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(writes.length, 2);
    for (const body of writes) {
      assert.equal(body.number, "0");
      assert.equal(body.profileId, target.discord_id);
      assert.equal(body.phone, undefined);
      assert.equal(body.preferredHollow, undefined);
    }
    assert.equal(requests.length, 0);
    const jersey = identity.getByRole("img", { name: "Jersey 0", exact: true });
    await jersey.waitFor();
    const offset = await jersey.evaluate((sweater) => {
      const digits = [...sweater.querySelectorAll("path[transform]")].map(
        (path) => path.getBoundingClientRect(),
      );
      const box = sweater.getBoundingClientRect();
      const left = Math.min(...digits.map((digit) => digit.left));
      const right = Math.max(...digits.map((digit) => digit.right));
      return (left + right - box.left - box.right) / 2;
    });
    assert.ok(
      Math.abs(offset) < 1,
      "A single digit stays centered on the jersey",
    );
    await screenshot("profile-operator");
    await work.click();
    // The one session leads straight to the pair; a Walk-in without one stays a press away.
    const pair = panel(target.person.name);
    await button(pair, "Sharpened").waitFor();
    await assertStyleOrder(page, "work");
    await assertLayerFits(pair, "Profile sharpening");
    await screenshot("profile-session-pair");
    await button(pair, "Change session").click();
    const question = panel(`Sharpen for ${target.person.name}`);
    await question.getByRole("button", { name: /^Walk-in/ }).click();
    await pair.getByText("Walk-in, no session").waitFor();
    await screenshot("profile-walk-in");
    await page.keyboard.press("Escape");
    // The person stands where the pair stood and has the same name.
    await pair.getByText("Walk-in, no session").waitFor({ state: "hidden" });
    await work.waitFor();
    assert.equal(writes.length, 2);

    await editPhone.click();
    await input.waitFor();
    assert.equal(await input.inputValue(), "(415) 555-0132");
    await button(contact, "Clear").click();
    await page.getByText("They can still add a number later.").waitFor();
    await page.keyboard.press("Escape");
    await page
      .getByText("They can still add a number later.")
      .waitFor({ state: "hidden" });
    await input.fill("4155550119");
    await button(contact, "Save").click();
    await contact.getByText("They asked us not to keep a number.").waitFor();
    assert.equal(await input.count(), 0);
    assert.equal(await button(contact, "Save").count(), 0);
    assert.equal(writes.length, 3);
    assert.equal(writes[2].personId, target.person.id);
    await button(contact, "Back to player").click();
    await contact.waitFor({ state: "hidden" });

    // Losing the same editor through account change clears both the saved number and the draft.
    await editPhone.click();
    await input.waitFor();
    await input.fill("4155550188");
    viewer.discord_id = "100000000000000067";
    viewer.person.id = "431ea52a-0001-4000-8000-000000000067";
    await refresh();
    await contact.waitFor({ state: "hidden" });
    assert.equal(await page.locator("input[type=tel]").count(), 0);
    await editPhone.click();
    assert.equal(await input.inputValue(), "(415) 555-0132");
    await input.fill("4155550177");
    manager = false;
    await refresh();
    await contact.waitFor({ state: "hidden" });
    await editPhone.waitFor({ state: "hidden" });
    await work.waitFor();
    assert.equal(await page.locator("input[type=tel]").count(), 0);
    await screenshot("profile-manager-revoked");

    manager = true;
    await refresh();
    await editPhone.waitFor();
    delay = true;
    await editPhone.click();
    await started.promise;
    await contact.getByRole("status").waitFor();
    teamOn = false;
    await refresh();
    await contact.waitFor({ state: "hidden" });
    release.resolve();
    await finished.promise;
    await editPhone.waitFor({ state: "hidden" });
    await work.waitFor();
    assert.equal(await page.locator("input[type=tel]").count(), 0);
    assert.equal(writes.length, 3);

    // A manager on their own explicit row still records a refusal when clearing.
    teamOn = true;
    delay = false;
    Object.assign(viewer, structuredClone(target));
    await page.goto(
      `${origin}/profile?guild=${guildId}&id=${target.discord_id}`,
    );
    await editPhone.click();
    await contact
      .getByText("Your Captains, Alternates and managers see it.")
      .waitFor();
    await button(contact, "Clear").click();
    await page.getByText("Only you can add a number again.").waitFor();
    await page.keyboard.press("Escape");
    await page
      .getByText("Only you can add a number again.")
      .waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await contact.waitFor({ state: "hidden" });
    assert.equal(writes.length, 3);
  } finally {
    jordan.reservations = booked;
    release.resolve();
    await page.unroute(profilePath, read);
    await page.unroute(phonePath, phone);
    await page.unroute(writePath, save);
  }
}
