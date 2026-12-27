import assert from "node:assert/strict";
import { APP_NAMES } from "../src/core/app-names.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  TESTFLIGHT,
} from "../src/core/downloads.ts";
import { publicUrl } from "../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { ICE_OWLS, player, SUB_GOALIES } from "../src/review/cast.ts";
import { assertReadable } from "./browser-media.mjs";
import { asSaid } from "./said.mjs";

const owl = (name) => player(ICE_OWLS, name).name;
const DUNLOP = owl("Dunlop");
const HOLLANDER = owl("Hollander");
const SHORESY = owl("Shoresy");
const MOREAU = owl("Moreau");
const LATE = owl("Conway");
const { name: SUB, number: SUB_NUMBER } = player(SUB_GOALIES, "Gaffney");

const footprint = (target) =>
  target.evaluate((node) => [
    node.offsetTop,
    node.offsetLeft,
    node.offsetHeight,
    node.offsetWidth,
  ]);

/** In a guide each button names its store. */
export async function checkDownloads(page, app) {
  const name = APP_NAMES[app];
  const group = page.getByRole("navigation", { name: `Get ${name}` });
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
        [...mark.classList].find((name) =>
          name.startsWith("platform-mark--"),
        ) ?? null,
      ];
    }),
  );
  assert.deepEqual(
    actions,
    [
      ["iPhone TestFlight", TESTFLIGHT[app], "platform-mark--ios"],
      [
        "Android APK",
        `${DOWNLOADS_URL}#${name.toLowerCase()}`,
        "platform-mark--android",
      ],
      ["Android F-Droid", FDROID_URL, "platform-mark--fdroid"],
      ["Open in browser", publicUrl(`/apps/${app}`, CANONICAL_ORIGIN), null],
    ],
    `${name} downloads`,
  );
  await assertReadable(page, ".download-links .button", `${name} downloads`);
}

const said = (page, text) =>
  page
    .locator(".toast")
    .getByText(asSaid(text, true), { exact: true })
    .waitFor();
const undo = (page) =>
  page.locator(".toast").getByRole("button", { name: "Undo" }).click();

/** The late skater’s answer is one answer, on the bench and on the card. */
export async function checkReplies(page) {
  const bench = page.getByRole("group", {
    name: `${LATE}’s reply`,
    exact: true,
  });
  const card = page.locator("#card");
  const count = page.locator("#count .roll > .vh");
  const box = await footprint(bench);
  async function verify(reply, skaters) {
    for (const button of [
      bench.getByRole("button", { name: reply, exact: true }),
      card.getByRole("button", {
        name: `${LATE}’s reply: ${reply}`,
        exact: true,
      }),
    ])
      assert.equal(await button.getAttribute("aria-pressed"), "true", reply);
    assert.equal(
      await page.locator('.slab[data-lu] [aria-pressed="true"]').count(),
      1,
    );
    assert.equal(await count.textContent(), String(skaters));
    assert.equal(
      await page.locator("#count-said").textContent(),
      `${LATE} is ${reply === "Maybe" ? "a maybe" : reply.toLowerCase()}. ${skaters} skaters and 1 goalie.`,
    );
    assert.ok(
      await card
        .getByText(`Skaters ${skaters} of 12`, { exact: true })
        .isVisible(),
    );
    assert.deepEqual(await footprint(bench), box, `${reply} moved the choice`);
  }
  for (const [reply, skaters] of [
    ["In", 11],
    ["Maybe", 10],
    ["Out", 10],
  ]) {
    await bench.getByRole("button", { name: reply, exact: true }).click();
    await verify(reply, skaters);
  }
  assert.ok(
    await card.getByText("Out 1, no reply 1", { exact: true }).isVisible(),
  );
  for (const [reply, skaters] of [
    ["Maybe", 10],
    ["In", 11],
  ]) {
    await card
      .getByRole("button", { name: `${LATE}’s reply: ${reply}` })
      .click();
    await verify(reply, skaters);
  }
}

/** The card on every day of the week, up to the lines. */
export async function checkWeek(page) {
  const days = page.locator("#days").getByRole("button");
  const heading = page.locator("#card h3");
  assert.equal(await days.count(), 8);
  for (const day of await days.all()) {
    await day.click();
    assert.equal(await day.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('#days [aria-pressed="true"]').count(), 1);
    const words = await day.getAttribute("aria-label");
    const skaters = /(\d+) skaters in/.exec(words)?.[1];
    assert.equal(
      await heading.textContent(),
      skaters ? "Ice Owls vs Northshore" : "Lines for Northshore",
    );
    if (skaters)
      assert.ok(
        await page
          .locator("#card")
          .getByText(`Skaters ${skaters} of 12`)
          .isVisible(),
        words,
      );
  }
}

/** Every plan of the week, a duty taken and given back, a spot at Drop-in. */
export async function checkPlans(page) {
  const seven = page.locator("#seven");
  const detail = page.locator("#plan-detail");
  for (const plan of await seven.getByRole("button").all()) {
    await plan.click();
    assert.equal(await plan.getAttribute("aria-pressed"), "true");
    const what = await plan.locator(".seven__what").textContent();
    assert.equal(await detail.locator(".plans__what b").textContent(), what);
  }
  await seven.getByRole("button", { name: /Northshore/ }).click();
  await detail.getByRole("button", { name: "Take it" }).click();
  await said(page, `Water is on ${LATE}`);
  assert.equal(await detail.locator("[data-taken]").textContent(), LATE);
  await undo(page);
  assert.ok(await detail.getByRole("button", { name: "Take it" }).isVisible());
  await seven.getByRole("button", { name: /Drop-in/ }).click();
  const goalie = detail.getByRole("button", { name: "Goalie", exact: true });
  await goalie.click();
  await said(page, "Going as a goalie");
  assert.equal(await goalie.getAttribute("aria-pressed"), "true");
  await undo(page);
  assert.equal(await goalie.getAttribute("aria-pressed"), "false");
}

/** Another picture of an enlarged app: by its tab, or by the picture itself
 * where the pictures stand side by side. */
export async function pickLarge(dialog, at) {
  const tab = dialog.locator(".slab button").nth(at);
  if (await tab.isVisible()) return tab.click();
  await dialog.getByRole("img").nth(at).click();
  await dialog.getByRole("button", { name: "Zoom" }).click();
}

/** The pictures of each app, side by side and as large as the window. */
export async function checkGallery(page) {
  for (const name of ["Stride", "Rally", "Grind", "Front Office"]) {
    const section = page.getByRole("region", { name, exact: true });
    const tabs = section.locator(".shots .slab").getByRole("button");
    const enlarge = section.getByRole("button", {
      name: `Enlarge ${name}`,
      exact: true,
    });
    assert.equal(await tabs.count(), 3);
    for (const tab of await tabs.all()) {
      const box = await footprint(enlarge);
      await tab.click();
      assert.equal(await tab.getAttribute("aria-pressed"), "true");
      const picture = section.locator('.h-shot[data-at="0"] img');
      await picture.evaluate((image) => image.decode());
      assert.ok(await picture.getAttribute("alt"));
      assert.deepEqual(await footprint(enlarge), box, `${name} moved`);
    }
    await enlarge.click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    await dialog.waitFor();
    const large = dialog.locator("img[data-on]");
    const first = await large.getAttribute("src");
    assert.equal(
      first,
      await section
        .locator('.h-shot[data-at="0"] img')
        .evaluate((image) => new URL(image.currentSrc).pathname),
    );
    // The pictures fill the room they have, up and down or side to side.
    const filled = await dialog.locator(".h-view__room").evaluate((room) => {
      const shown = [...room.children].filter((image) => image.offsetWidth);
      const wide = shown.reduce((sum, image) => sum + image.offsetWidth, 0);
      // The room ends above the phone's own strip at the foot.
      const edge = getComputedStyle(room);
      const inside = (size, ...edges) =>
        edges.reduce(
          (left, name) => left - Number.parseFloat(edge[name]),
          size,
        );
      return Math.max(
        shown[0].offsetHeight /
          inside(room.clientHeight, "paddingTop", "paddingBottom"),
        wide / inside(room.clientWidth, "paddingLeft", "paddingRight"),
      );
    });
    assert.ok(filled > 0.95, `${name} fills ${filled} of the window`);
    await pickLarge(dialog, 0);
    assert.notEqual(await large.getAttribute("src"), first);
    await large.evaluate((image) => image.decode());
    assert.equal(await tabs.first().getAttribute("aria-pressed"), "true");
    const zoom = dialog.getByRole("button", { name: "Zoom" });
    await zoom.click();
    assert.equal(await zoom.getAttribute("aria-pressed"), "true");
    await zoom.click();
    if (name === "Rally") await page.goBack();
    else if (name === "Grind") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(
      (name) => document.activeElement.ariaLabel === name,
      `Enlarge ${name}`,
    );
  }
}

/** The skater’s ranks: the two mistakes, a way out, the save, and the goalie. */
export async function checkPositions(page) {
  const section = page.locator("#positions");
  const ranks = section.locator("#ranks li");
  const skater = section.getByRole("button", { name: "Skater", exact: true });
  const goalie = section.getByRole("button", { name: "Goalie", exact: true });
  const dialog = page.getByRole("dialog", { name: `Rank ${LATE}’s positions` });
  const error = dialog.getByRole("alert");
  const save = dialog.getByRole("button", { name: "Save" });
  const pick = (place, rank) =>
    dialog
      .getByRole("combobox", { name: place, exact: true })
      .selectOption(rank);
  const before = await ranks.allTextContents();
  assert.deepEqual(before, ["Defense1st", "Wing2nd", "Center3rd"]);
  await skater.click();
  await pick("Center", "1st");
  await save.click();
  assert.equal(await error.textContent(), "Use each rank once");
  await pick("Center", "No");
  assert.ok(await error.isHidden());
  await pick("Defense", "3rd");
  await save.click();
  assert.equal(await error.textContent(), "Pick a 1st choice");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await ranks.allTextContents(), before);
  await skater.click();
  await page.goBack();
  await dialog.waitFor({ state: "detached" });
  await skater.click();
  await pick("Defense", "No");
  await pick("Wing", "1st");
  await pick("Center", "2nd");
  await save.click();
  await said(page, "Positions saved");
  assert.deepEqual(await ranks.allTextContents(), ["Wing1st", "Center2nd"]);
  await goalie.click();
  await said(page, `${LATE} plays goalie`);
  assert.deepEqual(await ranks.allTextContents(), ["Goalie"]);
  await undo(page);
  assert.deepEqual(await ranks.allTextContents(), ["Wing1st", "Center2nd"]);
}

/** Two wings change places and the lines go out. */
export async function checkLineup(page) {
  const section = page.locator("#lineup");
  const left = section.locator('#line-ice [data-pos="LW"] > b');
  const press = (name) =>
    section.getByRole("button", { name, exact: true }).click();
  const publish = section.getByRole("button", {
    name: "Publish lineup",
    exact: true,
  });
  assert.equal(await left.textContent(), DUNLOP);
  await press("Swap left wings");
  assert.equal(await left.textContent(), MOREAU);
  await press("Swap back");
  assert.equal(await left.textContent(), DUNLOP);
  await press("Swap left wings");
  await publish.click();
  assert.ok(await publish.isHidden());
  assert.equal(
    await section
      .locator("#posted")
      .innerText()
      .then((text) => text.replaceAll(/\s+/g, " ").trim()),
    `ice-owls ${MOREAU}, ${HOLLANDER}, ${SHORESY}`,
  );
  await press("Start over");
  assert.equal(await left.textContent(), DUNLOP);
  assert.ok(await publish.isVisible());
}

/** The sub says yes and stands in the net. */
export async function checkGoalie(page) {
  const net = page.locator("#net");
  for (const [press, picture] of [
    [`Try ${SUB}’s reply`, `${SUB}, number ${SUB_NUMBER}, beside the net`],
    [`Put ${SUB} in goal`, `${SUB}, number ${SUB_NUMBER}, in the net`],
    ["Start over", "The Ice Owls’ net is empty"],
  ]) {
    await page.getByRole("button", { name: press, exact: true }).click();
    assert.equal(await net.getAttribute("aria-label"), picture);
    assert.equal(await page.locator("#beats [aria-current]").count(), 1);
  }
  await page
    .getByRole("button", { name: `Try ${SUB}’s reply`, exact: true })
    .waitFor();
}

/** Two cycles for a pass, from one pass to twenty. */
export async function checkRing(page) {
  const section = page.locator("#sharpener");
  const button = (name) => section.getByRole("button", { name, exact: true });
  const verify = async (passes) =>
    assert.equal(
      await page.locator("#ring-said").textContent(),
      `${passes} ${passes === 1 ? "pass" : "passes"}, ${passes * 2} cycles, ${135 - passes * 2} left on the ring`,
    );
  await section.locator('#cut-kind [data-value="13"]').click();
  await verify(13);
  await section.locator('#cut-kind [data-value="10"]').click();
  await verify(10);
  for (const [name, end, step] of [
    ["One pass more", 20, 1],
    ["One pass less", 1, -1],
  ]) {
    const start = step > 0 ? 10 : 20;
    for (let passes = start; passes !== end; ) {
      await button(name).click();
      passes += step;
      if (Math.abs(passes - end) < 2) await verify(passes);
    }
    assert.ok(await button(name).isDisabled());
  }
}

/** Every place on the plan of the rink says its name. */
export async function checkPlan(page) {
  const plan = page.locator("#plan");
  const pins = plan.locator(".floor-pin:visible");
  assert.ok((await pins.count()) > 2);
  for (const pin of await pins.all()) {
    await pin.focus();
    await page.keyboard.press("Enter");
    const [name] = (await pin.getAttribute("aria-label")).split(" · ");
    assert.equal(await plan.locator(".floor-chip b").textContent(), name);
    await page.keyboard.press("Enter");
    assert.equal(await plan.locator(".floor-chip").textContent(), "");
  }
}
