import assert from "node:assert/strict";
import { NO_FIRST_CHOICE, RANK_TWICE } from "../src/copy.ts";
import { APP_NAMES } from "../src/core/app-names.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  TESTFLIGHT,
} from "../src/core/downloads.ts";

const footprint = (target) =>
  target.evaluate((node) => [
    node.offsetTop,
    node.offsetLeft,
    node.offsetHeight,
    node.offsetWidth,
  ]);

export async function checkDownloads(page, app) {
  const name = APP_NAMES[app];
  const group = page.getByRole("navigation", { name: `${name} downloads` });
  const actions = await group.getByRole("link").evaluateAll((links) =>
    links.map((link) => {
      const mark = link.querySelector("svg");
      const box = link.getBoundingClientRect();
      const icon = mark.getBoundingClientRect();
      if (
        !icon.width ||
        !icon.height ||
        icon.left < box.left ||
        icon.right > box.right ||
        link.scrollWidth > link.clientWidth
      )
        throw new Error(`Clipped download action: ${link.textContent}`);
      return [
        link.textContent,
        link.href,
        [...mark.classList].find((name) => name.startsWith("platform-mark--")),
        getComputedStyle(link).getPropertyValue("--primary").trim(),
      ];
    }),
  );
  assert.deepEqual(
    actions,
    [
      ["TestFlight", TESTFLIGHT[app], "platform-mark--ios", "#4aa5ff"],
      [
        "APK",
        `${DOWNLOADS_URL}#${name.toLowerCase()}`,
        "platform-mark--android",
        "#34a853",
      ],
      ["F-Droid", FDROID_URL, "platform-mark--fdroid", "#8ab000"],
    ],
    `${name} downloads`,
  );
}

export async function checkReplies(page) {
  const opening = page.getByRole("radiogroup", { name: "Try Lu’s reply" });
  const card = page.getByRole("radiogroup", { name: "Lu’s game card reply" });
  const seats = page.locator('[data-scene="bench"]');
  const openingBox = await footprint(opening),
    cardBox = await footprint(card);
  async function verify(reply, skating) {
    const answer =
      reply === "Maybe"
        ? "Lu said Maybe"
        : reply === "Out"
          ? "Lu is out"
          : "Lu is in";
    for (const group of [opening, card]) {
      assert.ok(
        await group
          .getByRole("radio", { name: reply, exact: true })
          .isChecked(),
      );
      assert.equal(await group.locator("input:checked").count(), 1);
    }
    const tally = `${skating} skaters · 1 goalie`;
    assert.equal(await seats.locator(".arena-large").textContent(), answer);
    assert.equal(
      await seats.locator(".arena-digit").textContent(),
      String(skating + 1),
    );
    assert.equal(await seats.locator(".arena-small").textContent(), tally);
    assert.equal(
      await seats.getAttribute("aria-label"),
      `The Ice Owls bench with ${skating} skaters and 1 goalie. ${reply === "In" ? "Lu, number 27, has taken the open seat." : "Seat 27 is open."}`,
    );
    assert.equal(
      await seats.locator(".bench").getAttribute("data-playing"),
      String(reply === "In"),
    );
    const lines = page.locator(".teamsheet > div");
    assert.equal(
      await lines.nth(1).locator("span").last().textContent(),
      reply === "In" ? "Kim, Rae, Lu" : "Kim, Rae",
    );
    assert.deepEqual(
      await lines.last().locator("span").allTextContents(),
      reply === "Maybe" ? ["Maybe 2", "Pip, Lu"] : ["Maybe 1", "Pip"],
    );
    assert.equal(
      await page.locator(".message-line b").textContent(),
      `Skaters ${skating} of 15 · 1 goalie`,
    );
    assert.deepEqual(await page.locator(".tally span").allTextContents(), [
      reply === "Out" ? "Out 4" : "Out 3",
      "No reply 3",
    ]);
    const jersey = page
      .locator(".channel svg text")
      .filter({ hasText: /^27$/ });
    assert.equal(await jersey.count(), 1, "Lu has one jersey on the card");
    const stop =
      reply === "In"
        ? ".game-bench .game-arrival[data-lu]"
        : reply === "Maybe"
          ? ".teamsheet > div:last-child"
          : ".reply-heading";
    assert.ok(
      await jersey.evaluate((number, selector) => {
        const card = number.closest(".channel");
        for (const a of card.getAnimations({ subtree: true })) a.finish();
        const slot = card.querySelector(selector).getBoundingClientRect();
        const box = number.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        return (
          x > slot.left && x < slot.right && y > slot.top && y < slot.bottom
        );
      }, stop),
      `Lu's jersey reached ${reply}`,
    );
    assert.deepEqual(await footprint(opening), openingBox);
    assert.deepEqual(await footprint(card), cardBox);
  }
  await opening.locator("label").first().click();
  await verify("In", 11);
  await opening
    .getByRole("radio", { name: "In", exact: true })
    .press("ArrowRight");
  await page.keyboard.press("Space");
  await verify("Maybe", 10);
  await card.locator("label").last().click();
  await verify("Out", 10);
  await card
    .getByRole("radio", { name: "Out", exact: true })
    .press("ArrowLeft");
  await page.keyboard.press("Space");
  await verify("Maybe", 10);
  await card
    .getByRole("radio", { name: "Maybe", exact: true })
    .press("ArrowLeft");
  await page.keyboard.press("Space");
  await verify("In", 11);
}

async function closeDialog(page, opener) {
  const dialog = page.getByRole("dialog");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(
    (el) => document.activeElement === el,
    await opener.elementHandle(),
  );
}

async function loaded(photo) {
  await photo.scrollIntoViewIfNeeded();
  return photo.evaluate(async (img) => {
    if (!img.complete)
      await new Promise((resolve, reject) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", () => reject(new Error(img.src)), {
          once: true,
        });
      });
    if (!img.naturalWidth) throw new Error(img.src);
    return img.currentSrc;
  });
}

export async function checkPhotos(page) {
  const galleries = page.locator(".shot");
  assert.equal(await galleries.count(), 5);
  const available = [];
  for (const gallery of await galleries.all()) {
    const photo = gallery.locator("picture img");
    await loaded(photo);
    // A cropped sheet has no phone frame reserving its height before load.
    if (await gallery.evaluate((el) => el.classList.contains("short"))) {
      const proportions = await photo.evaluate((img) => [
        img.naturalWidth * Number(img.getAttribute("height")),
        img.naturalHeight * Number(img.getAttribute("width")),
      ]);
      assert.equal(
        proportions[0],
        proportions[1],
        "Reserve the sheet’s actual height",
      );
    }
    const initial = await footprint(gallery.locator(".screen"));
    const opener = gallery.getByRole("button", { name: /^Enlarge / });
    const tabs = gallery.locator(".shot-tabs button");
    const alternatives = await tabs.count();
    available.push(await tabs.allTextContents());
    const views = new Set();
    for (let i = 0; i < Math.max(1, alternatives); i++) {
      if (alternatives) {
        await tabs.nth(i).press("Enter");
        assert.equal(await tabs.nth(i).getAttribute("aria-pressed"), "true");
        assert.equal(await gallery.locator('[aria-pressed="true"]').count(), 1);
      }
      const url = await loaded(photo);
      assert.ok(new URL(url).pathname.startsWith("/docs/img/"));
      assert.ok(await photo.getAttribute("alt"));
      assert.equal(await photo.getAttribute("loading"), "lazy");
      views.add(url);
      assert.deepEqual(await footprint(gallery.locator(".screen")), initial);
    }
    assert.equal(views.size, Math.max(1, alternatives));
    if (alternatives) {
      await opener.focus();
      await opener.press("Enter");
    } else {
      await opener.click();
    }
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const enlarged = dialog.getByRole("img");
    await loaded(enlarged);
    assert.equal(
      await enlarged.getAttribute("alt"),
      await photo.getAttribute("alt"),
    );
    await closeDialog(page, opener);
    if (alternatives) await tabs.first().press("Enter");
  }
  assert.deepEqual(available, [
    ["Next game", "Calendar", "Profile"],
    [],
    ["Lineup", "Roll call", "Wrap-up"],
    ["Roster", "Hollow", "Confirm"],
    ["Server overview", "Sync history", "Settings"],
  ]);
}

export async function checkPositions(page) {
  const demo = page.locator("#positions");
  const opener = demo.getByRole("button", { name: "Skater" });
  const ranks = demo.locator(".ranking strong");
  const original = await ranks.allTextContents();
  const box = await footprint(opener);
  assert.deepEqual(original, ["Center", "Wing", "Defense"]);
  await demo.getByRole("button", { name: "Goalie" }).click();
  assert.deepEqual(await footprint(opener), box);
  assert.deepEqual(await ranks.allTextContents(), ["Goalie"]);
  await opener.focus();
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Rank Lu’s positions" });
  await dialog.waitFor();
  const save = dialog.getByRole("button", { name: "Save" });
  const select = dialog.getByRole("combobox");
  await select.nth(0).selectOption("3");
  await save.click();
  assert.equal(await dialog.getByRole("alert").textContent(), RANK_TWICE);
  await select.nth(0).selectOption("no");
  await save.click();
  assert.equal(await dialog.getByRole("alert").textContent(), NO_FIRST_CHOICE);
  await closeDialog(page, opener);
  assert.deepEqual(await ranks.allTextContents(), ["Goalie"]);
  await opener.press("Enter");
  assert.equal(await select.first().inputValue(), "1");
  await select.first().selectOption("no");
  await select.nth(1).selectOption("1");
  await save.click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await ranks.allTextContents(), ["Wing", "Defense"]);
  assert.deepEqual(await footprint(opener), box);
  await opener.press("Enter");
  assert.equal(await select.first().inputValue(), "no");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
}

export async function checkLineup(page) {
  const demo = page.locator(".line-demo");
  const wing = demo.locator('[data-place="LW"] .rink-name');
  const spare = demo.locator(".spare strong");
  const swap = demo.locator(".line-actions button").first();
  const publish = demo.getByRole("button", { name: "Publish lineup" });
  const box = await footprint(swap);
  for (const [player, next] of [
    ["Sam", "Bo"],
    ["Bo", "Sam"],
    ["Sam", "Bo"],
  ]) {
    await swap.press("Enter");
    assert.equal(await wing.textContent(), player);
    assert.equal(await spare.textContent(), next);
    assert.deepEqual(await footprint(swap), box);
  }
  await publish.click();
  assert.ok(await publish.isDisabled());
  assert.equal(
    await demo.locator(".line-title span").textContent(),
    "Line 1 · Published",
  );
  await demo.getByRole("button", { name: "Replay" }).press("Enter");
  assert.equal(await wing.textContent(), "Bo");
  assert.ok(await publish.isEnabled());

  const next = page.locator("#goalie [data-next]");
  const position = await footprint(next);
  const net = page.locator('#goalie [data-scene="net"]');
  for (const [state, label, pose] of [
    ["Not placed", "Place Remy in goal", "bench"],
    ["In goal", "Start over", "goal"],
    ["Invited", "Try Remy’s reply", ""],
  ]) {
    await next.press("Enter");
    assert.equal(
      await next.locator('span[aria-hidden="false"]').textContent(),
      label,
    );
    assert.equal(await page.locator("[data-invitation]").textContent(), state);
    assert.equal(await net.getAttribute("data-cover"), pose);
    assert.equal(await net.locator(".sweater").isVisible(), Boolean(pose));
    assert.equal(await net.locator(".s-net-sign").isVisible(), !pose);
    assert.equal(await page.locator(".stages li:visible").count(), 1);
    assert.deepEqual(await footprint(next), position);
  }
}
