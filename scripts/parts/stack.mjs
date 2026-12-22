import assert from "node:assert/strict";

/** The list of jobs by keyboard, and pressed while it moves. */
export async function check({ page }) {
  await page.reload();
  const stack = page.getByRole("region", { name: "Changes", exact: true });
  const line = (name) => stack.getByRole("button", { name, exact: true });
  const focus = () => page.evaluate(() => document.activeElement?.textContent);
  const open = async (job) => {
    const button = line(`Job ${job} Now`);
    await button.waitFor();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await stack.getByRole("region").count(), 1);
  };
  const expand = async (job) => {
    await line(`Job ${job} Waits`).press("Enter");
    // The press answers at once, however long the rest moves.
    await open(job);
    assert.equal(await focus(), `Job ${job} Now`);
  };

  // One heading and one stop for each job, in the order they are seen.
  await open(1);
  assert.equal(await stack.getByRole("heading", { level: 3 }).count(), 4);
  await line("Job 1 Now").focus();
  await page.keyboard.press("Shift+Tab");
  const stops = [];
  for (let stop = 0; stop < 7; stop++) {
    await page.keyboard.press("Tab");
    stops.push(await focus());
  }
  assert.deepEqual(stops, [
    "Job 1 Now",
    "Finish 1",
    "Press 0",
    "Later",
    "Job 2 Waits",
    "Job 3 Waits",
    "Job 4 Waits",
  ]);

  // Two presses in a row, the second one while the first still moves.
  await expand(3);
  await expand(2);
  await line("Job 2 Now").press("Enter");
  await line("Job 2 Waits").waitFor();
  assert.equal(await stack.getByRole("region").count(), 0);
  await expand(1);

  // The next one works from the first frame, and has the focus.
  await stack.getByRole("button", { name: "Finish 1" }).press("Enter");
  await open(2);
  assert.equal(await focus(), "Job 2 Now");
  await page.setViewportSize({ width: 700, height: 844 });
  await stack.getByRole("button", { name: "Press 0" }).click();
  await stack.getByRole("button", { name: "Press 1" }).waitFor();

  // To the back of the line and once more, before the first has arrived.
  await stack.getByRole("button", { name: "Later" }).press("Enter");
  await open(3);
  await line("Job 4 Waits").click();
  await open(4);

  // Somebody else takes the open one away. The focus is elsewhere, so it is said.
  const away = page.getByRole("button", { name: "Take the open one away" });
  await away.press("Enter");
  await open(3);
  assert.match(await focus(), /Take the open one away/);
  await stack
    .getByRole("status")
    .filter({ hasText: /^Job 3$/ })
    .waitFor();

  // The last one is no button, and the empty list keeps the focus.
  await away.press("Enter");
  await stack
    .getByRole("button", { name: /^Job/ })
    .waitFor({ state: "hidden" });
  await stack.getByRole("button", { name: "Finish 2" }).press("Enter");
  await stack.getByRole("heading").waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement?.ariaLabel),
    "Changes",
  );
  await page.getByRole("button", { name: "New job" }).press("Enter");
  await stack.getByRole("heading", { name: "Job 1 Now" }).waitFor();
}
