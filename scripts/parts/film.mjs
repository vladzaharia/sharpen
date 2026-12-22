import assert from "node:assert/strict";

/** The real film: it waits to be wanted, one plays at a time, the ruler leads
 * it, and it stops when it cannot be seen. */
export async function check({ page }) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const moment = (name, label = "The moment") =>
    page
      .getByRole("group", { name: label, exact: true })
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
  assert.equal(await clock(), "0:02");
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
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowRight");
  assert.equal(await at(), 1.1);
  await strip.evaluate((node) =>
    node.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const track = await strip.locator(".hone-ruler__track").boundingBox();
  // The strip climbs, so a finger on it does too.
  const tall = await strip
    .locator(".hone-ruler__track")
    .evaluate((node) => node.offsetHeight);
  const on = (share) => [
    track.x + track.width * share,
    track.y + track.height - tall / 2 - (track.height - tall) * share,
  ];
  await page.mouse.move(...on(0.05));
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
  await page.context().setOffline(true);
  await reel("Not opened yet").getByText("Film needs a signal").waitFor();
  await page.context().setOffline(false);
  await reel("Not opened yet").getByRole("button").waitFor();

  // Pictures come where the clip has them, and play still leads to the film.
  const row = (name) => page.getByRole("link", { name }).locator("img");
  await page.getByRole("link", { name: "Beat Foxes" }).scrollIntoViewIfNeeded();
  await row("Beat Bears").waitFor();
  await row("Beat Hawks").waitFor();
  assert.equal(await row("Beat Owls").count(), 0);
  assert.equal(await row("Beat Foxes").count(), 0);
  await moment("After", "The assist").scrollIntoViewIfNeeded();
  for (const name of ["Before", "Decision", "After"])
    await moment(name, "The assist").locator("img").waitFor();
  await reel("Tuesday, your assist").locator(".hone-reel__still").waitFor();
  assert.equal(await moment("After", "The shift").locator("img").count(), 0);
  await moment("After", "The assist").click();
  assert.equal(
    await page
      .getByRole("slider", { name: "Time of the assist" })
      .getAttribute("value"),
    "3.2",
  );
}
