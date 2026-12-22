import assert from "node:assert/strict";

/** The frame by itself: its landmarks, its places, Back, and what a turned tablet keeps. */
export async function check({ page }) {
  const { width, height } = page.viewportSize();
  const own = new URL(page.url());
  const open = async (search = "") => {
    const volume = own.searchParams.get("volume");
    const app = { loud: "player", working: "sharpening", calm: "dashboard" };
    await page.goto(
      `${own.origin}/web/parts/frame.html?volume=${volume}&app=${app[volume]}&level=basic${search}`,
    );
    await page.getByRole("banner").waitFor();
  };
  const path = () =>
    page.evaluate(() => location.pathname.split("frame.html")[1]);
  const focused = () =>
    page.evaluate(() => document.activeElement?.textContent.trim());
  const wide = () =>
    page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const phone = width < 768;
  await open();

  // One of each landmark, and the way past the places comes first.
  for (const role of ["banner", "main"])
    assert.equal(await page.getByRole(role).count(), 1, role);
  const places = page.getByRole("navigation", { name: "Places" });
  assert.equal(await places.count(), 1);
  assert(!(await page.locator("body").innerText()).includes("Hone"));
  await page.keyboard.press("Tab");
  assert.match(await focused(), /^Skip to/);
  await page.keyboard.press("Enter");
  assert.equal(
    await page.evaluate(() => document.activeElement.localName),
    "h1",
  );
  assert((await wide()) <= 0, "wider than the window");

  // Another place takes the focus and the title. Back gives both back.
  const calm = own.searchParams.get("volume") === "calm";
  const name = { loud: "Calendar", working: "Find player", calm: "Players" }[
    own.searchParams.get("volume")
  ];
  if (calm && !phone) {
    const group = page.getByRole("button", { name: /^Team/ });
    if ((await group.getAttribute("aria-expanded")) === "false")
      await group.click();
  }
  const link = places.getByRole("link", { name: new RegExp(`^${name}`) });
  const start = await path();
  await link.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { level: 1, name }).waitFor();
  assert.equal(await focused(), name);
  assert.match(await page.title(), new RegExp(`^${name} · `));
  assert((await wide()) <= 0, "wider than the window");
  await page.goBack();
  await page.getByRole("heading", { level: 1, name }).waitFor({
    state: "detached",
  });
  assert.equal(await path(), start);
  assert.match(await focused(), new RegExp(`^${name}`));

  // Pressed again, the place goes to its top.
  await link.click();
  await page.getByRole("heading", { level: 1, name }).waitFor();
  const scrolled = () =>
    page.evaluate(
      () => document.querySelector("main").scrollTop + window.scrollY,
    );
  await page.evaluate(() => {
    document.querySelector("main").scrollTop = 300;
    window.scrollTo(0, 300);
  });
  assert((await scrolled()) > 100);
  await link.click();
  await page.waitForFunction(
    () => document.querySelector("main").scrollTop + window.scrollY === 0,
  );

  // What was typed is still there when the window gets another width.
  await page.getByRole("button", { name: "Add note" }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await note.fill("Bring both jerseys");
  const field = await note.elementHandle();
  for (const turned of [820, 1180, width]) {
    await page.setViewportSize({ width: turned, height });
    assert(await field.evaluate((node) => node.isConnected));
    assert.equal(await note.inputValue(), "Bring both jerseys");
    assert((await wide()) <= 0, `wider than the window at ${turned}`);
  }
  await page.goBack();
  await note.waitFor({ state: "detached" });
  await page.getByRole("heading", { level: 1, name }).waitFor();

  if (calm) return;
  // What the page touches stands beside it, or behind "Details".
  await open();
  const line = page.getByText("Bring both jerseys, just in case.");
  if (width < 1100) {
    await page.getByRole("button", { name: "Details" }).click();
    await line.waitFor();
    await page.goBack();
    await line.waitFor({ state: "hidden" });
  } else await line.waitFor();

  // A link to a job opens it once and leaves the address.
  await open("&open=reply");
  const job = page.getByRole("button", { name: /Fog Hawks/ });
  await job.first().waitFor();
  assert(!page.url().includes("open="));
  assert(
    await page
      .locator('[aria-expanded="true"]', { hasText: "Fog Hawks" })
      .count(),
  );

  // Without a signal one line says so, asks again, and goes once it is back.
  await open("&signal=off&waiting=2");
  const strip = page.getByRole("status").filter({ hasText: "signal" });
  await strip.getByText("2 to send.").waitFor();
  assert((await wide()) <= 0, "wider than the window");
  const again = page.getByRole("button", { name: "Try again" });
  await again.click();
  await page.getByText("Still no signal.").waitFor();
  await again.click();
  await page.getByText("2 sent.").waitFor();
  await page.getByText("2 sent.").waitFor({ state: "detached" });
}
