import assert from "node:assert/strict";

/** The real film: it waits to be wanted, one plays at a time, the ruler leads
 * it, and it stops when it cannot be seen. */
export async function check({ page }) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const moment = (name) =>
    page
      .getByRole("group", { name: "The moment", exact: true })
      .getByRole("button", { name, exact: true });
  const reel = (name) => page.getByRole("region", { name, exact: true });
  const picture = (name) => reel(name).locator(".hone-reel__cut[data-shown]");
  const time = page.getByRole("slider", { name: "Time", exact: true });
  const strip = page.locator(".hone-ruler", { has: time });
  const go = (name) => strip.getByRole("button", { name, exact: true });
  const clock = () => time.getAttribute("aria-valuetext");
  const at = async () => Number(await time.getAttribute("value"));

  // It loads when it is wanted and stands at the decision.
  await reel("Sunday, your entry").scrollIntoViewIfNeeded();
  await picture("Sunday, your entry").waitFor();
  assert.equal(await clock(), "0:02.0");
  assert.equal(await reel("Not opened yet").locator("canvas").count(), 0);

  // It plays on, and a finger on the ruler leads it.
  await go("Play").click();
  await page.waitForFunction(
    (input) => Number(input.value) > 2.2,
    await time.elementHandle(),
  );
  await go("Pause").click();
  await time.focus();
  await page.keyboard.press("Home");
  assert.equal(await at(), 0);
  assert(
    await strip.evaluate(
      (node) =>
        node.querySelector(".ui-ruler__flag").getBoundingClientRect().left >=
        node.querySelector(".hone-ruler__go").getBoundingClientRect().right - 1,
    ),
    "the flag stands on the play button",
  );
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowRight");
  assert.equal(await at(), 0.6);
  await strip.evaluate((node) =>
    node.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const track = await strip.locator(".ui-ruler__track").boundingBox();
  // The strip climbs, so a finger on it does too.
  const tall = await strip
    .locator(".ui-ruler__track")
    .evaluate((node) => node.offsetHeight);
  const on = (share) => [
    track.x + track.width * share,
    track.y + track.height - tall / 2 - (track.height - tall) * share,
  ];
  // Away from the flag: a press on it is carried from where it was held.
  await page.mouse.move(...on(0.9));
  await page.mouse.down();
  await page.mouse.move(...on(0.5));
  assert(Math.abs((await at()) - 2) < 0.15, `the flag is at ${await at()}`);
  await page.mouse.up();

  // The moments share the playhead.
  await moment("After").click();
  assert.equal(await at(), 3.2);
  assert.equal(await moment("After").getAttribute("aria-pressed"), "true");

  // Another one that plays stops it.
  await moment("Before").click();
  await go("Play").click();
  await go("Pause").waitFor();
  await page.evaluate(() => {
    const drill = document.querySelector('[aria-label="Drill time"]');
    const strip = drill.closest(".hone-ruler");
    strip.querySelector("button").click();
  });
  await go("Play").waitFor();
  const drill = page.locator(".hone-ruler", {
    has: page.getByRole("slider", { name: "Drill time" }),
  });

  // A layer over it stops it.
  await strip.evaluate((node) =>
    node.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await go("Play").click();
  await go("Pause").waitFor();
  await button("Share clip").evaluate((node) => node.click());
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await go("Play").waitFor();

  // A still plays when it is pressed, and nothing lies on it then.
  const still = button("Play your assist, 2:28");
  await still.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await still.focus();
  await page.keyboard.press("Enter");
  if ((await still.getAttribute("aria-pressed")) !== "true")
    await page.keyboard.press("Enter");
  await page.locator(".hone-still[data-shown]").waitFor();
  await page.mouse.click(1, 1);

  // Out of sight it stops by itself.
  await drill.scrollIntoViewIfNeeded();
  const drillGo = drill.getByRole("button");
  if ((await drillGo.getAttribute("aria-label")) !== "Pause")
    await drillGo.click();
  await drill.getByRole("button", { name: "Pause" }).waitFor();
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Drill time"]')
        .closest(".hone-ruler")
        .querySelector("button")
        .getAttribute("aria-label") !== "Pause",
  );

  // What went wrong is said, with a way out.
  await reel("Not loaded").scrollIntoViewIfNeeded();
  await reel("Not loaded").getByText("Film didn’t load").waitFor();
  await reel("Not loaded").getByRole("button", { name: "Try again" }).waitFor();
  await reel("Taken away").scrollIntoViewIfNeeded();
  await reel("Taken away").getByRole("button", { name: "All clips" }).waitFor();
  // Said to the page only: with the network cut, a picture still on its way would fail.
  await page.evaluate(() => dispatchEvent(new Event("offline")));
  await reel("Not opened yet").getByText("Film needs a signal").waitFor();
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await reel("Not opened yet").getByRole("button").waitFor();

  for (const repair of repairs) await repair(await fresh(page));
}

/** The page again, with nothing that happened on it. */
async function fresh(page, before) {
  const next = await page.context().newPage();
  await before?.(next);
  await next.goto(page.url());
  return next;
}
const region = (page, name) => page.getByRole("region", { name, exact: true });
const drawn = (page, name) =>
  region(page, name).locator(".hone-reel__cut[data-shown]");
const see = (locator) =>
  locator.evaluate((node) =>
    node.scrollIntoView({ block: "center", behavior: "instant" }),
  );

/** The part that plays did not arrive: trying again asks for it again. */
async function asksAgain(first) {
  let broken = true;
  const next = await fresh(first, (page) =>
    page.route(/film\/engine\.tsx/, (route) => {
      return broken ? route.abort() : route.continue();
    }),
  );
  await see(region(next, "Not loaded"));
  const again = region(next, "Not loaded").getByRole("button", {
    name: "Try again",
  });
  await again.waitFor();
  broken = false;
  await again.focus();
  const askedAgain = next.waitForRequest(/film\/engine\.tsx/);
  await next.keyboard.press("Enter");
  // The button goes away, the focus stays with the film.
  await next.waitForFunction(() =>
    document.activeElement?.closest('[aria-label="Not loaded"]'),
  );
  // This film has no file: once the part is here it says so again.
  await askedAgain;
  await region(next, "Not loaded")
    .getByRole("button", { name: "Try again" })
    .waitFor();
  await next.close();
  await first.close();
}

/** Stills and moments keep a picture, not a film, and are drawn one at a time. */
async function keepsPictures(page) {
  await page.evaluate(() => {
    window.most = 0;
    const count = () => {
      window.most = Math.max(
        window.most,
        document.querySelectorAll(
          ":is(.hone-still, .hone-moments) .hone-reel__film",
        ).length,
      );
    };
    new MutationObserver(count).observe(document.body, {
      childList: true,
      subtree: true,
    });
  });
  await see(region(page, "Sunday, your entry"));
  await drawn(page, "Sunday, your entry").waitFor();
  await see(page.locator(".hone-moments").first());
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".hone-moments .hone-shot[data-of]").length >=
      3,
    undefined,
    { timeout: 10_000 },
  );
  await see(page.getByRole("button", { name: "Play your assist, 2:28" }));
  await page.locator(".hone-still .hone-shot[data-of]").first().waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector(
        ":is(.hone-still, .hone-moments) .hone-reel__film",
      ),
  );
  assert.equal(await page.evaluate(() => window.most), 1);
  const painted = await page
    .locator(".hone-still .hone-shot[data-of]")
    .first()
    .evaluate(
      (canvas) =>
        canvas
          .getContext("2d")
          .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3],
    );
  assert.equal(painted, 255, "the still is empty");

  // Another film in the same place is drawn too.
  const other = page.getByRole("button", { name: "Next film" });
  await see(other);
  await page.locator('.hone-shot[data-of="sunday"]').last().waitFor();
  await other.click();
  await page
    .locator('.hone-shot[data-of="monday"]')
    .waitFor({ timeout: 10_000 });
  await page.close();
}

/** Where the goalie's picture cannot stand alone, the rink is there. */
async function keepsTheRink(page) {
  const name = "Goalie clip elsewhere";
  await see(region(page, name));
  await drawn(page, name).waitFor();
  assert(
    await region(page, name)
      .locator(".hone-reel__side:not([data-net])")
      .isVisible(),
    "neither picture is there",
  );
  await page.close();
}

/** A row that is scrolled past loads nothing. */
async function waitsForAPress(page) {
  const row = page.locator("a", { hasText: "Beat Wolves" });
  await see(row);
  await row.locator(".hone-shot[data-of]").waitFor({
    state: "attached",
  });
  const asked = await row.evaluate(async (node) => {
    const frames = () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    const touch = (type) =>
      node.dispatchEvent(
        new PointerEvent(type, { pointerType: "touch", bubbles: true }),
      );
    touch("pointerdown");
    await frames();
    const before = !!node.querySelector(".hone-still[data-shown]");
    touch("pointercancel");
    return before;
  });
  assert(!asked, "a touch that may be a scroll loaded film");
  await page.close();
}

/** What is not to be seen does not take a press. */
async function pressesGoThrough(page) {
  const name = "Sunday, your entry";
  await see(region(page, name));
  await page.mouse.move(0, 0);
  const taken = await region(page, name)
    .getByRole("button", { name: "Angle", includeHidden: true })
    .evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      );
    });
  assert(!taken, "an unseen control takes the press");
  await page.close();
}

/** A playing film moves the flag and leaves the rest of the ruler alone. */
async function movesTheFlagOnly(page) {
  const strip = page.locator(".hone-ruler", {
    has: page.getByRole("slider", { name: "Time", exact: true }),
  });
  await see(strip);
  await drawn(page, "Sunday, your entry").waitFor();
  const past = (seconds) =>
    page.waitForFunction(
      (at) => +document.querySelector('input[aria-label="Time"]').value > at,
      seconds,
    );
  await strip.getByRole("button", { name: "Play", exact: true }).click();
  await past(1);
  // Taken once it plays: starting and stopping draw the button again.
  const name = await strip.getByText("Dolo has it").elementHandle();
  const props = await name.evaluateHandle(
    (node) => node[Object.keys(node).find((k) => k.startsWith("__reactProps"))],
  );
  await past(2.5);
  assert(
    await name.evaluate(
      (node, was) =>
        node[Object.keys(node).find((k) => k.startsWith("__reactProps"))] ===
        was,
      props,
    ),
    "the names were drawn again while it played",
  );
  await strip.getByRole("button", { name: "Pause" }).click();
  await page.close();
}

/** Pictures come where the clip has them, and a press still leads the film. */
async function showsPictures(page) {
  const moment = (name, label) =>
    page
      .getByRole("group", { name: label, exact: true })
      .getByRole("button", { name, exact: true });
  const row = (name) => page.getByRole("link", { name }).locator("img");
  await page
    .getByRole("link", { name: "Beat Barn Owls" })
    .scrollIntoViewIfNeeded();
  await row("Beat Lakers").waitFor();
  await row("Beat Fog Hawks").waitFor();
  assert.equal(await row("Beat Northshore").count(), 0);
  assert.equal(await row("Beat Barn Owls").count(), 0);
  await moment("After", "The assist").scrollIntoViewIfNeeded();
  for (const name of ["Before", "Decision", "After"])
    await moment(name, "The assist").locator("img").waitFor();
  await region(page, "Tuesday, your assist")
    .locator(".hone-reel__still")
    .waitFor();
  assert.equal(await moment("After", "The shift").locator("img").count(), 0);
  await moment("After", "The assist").click();
  assert.equal(
    await page
      .getByRole("slider", { name: "Time of the assist" })
      .getAttribute("value"),
    "3.2",
  );
  await page.close();
}

export const repairs = [
  asksAgain,
  keepsPictures,
  keepsTheRink,
  waitsForAPress,
  pressesGoThrough,
  movesTheFlagOnly,
  showsPictures,
];
