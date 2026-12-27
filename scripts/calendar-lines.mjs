/** The calendar's list: each thing is a line, found by its heading, that opens in place. */
// In the month the region carries the name of its day.
export const days = (page) =>
  page.getByRole("region", {
    name: /^(Days|Upcoming|(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \w{3} \d+)$/,
  });

/** Opens the line and gives it back. A lone line, or one kept in the address, is open already. */
export async function openLine(page, name) {
  const heading = days(page).getByRole("heading", { level: 2, name });
  await heading.waitFor();
  const press = heading.getByRole("button", { expanded: false });
  if (await press.count()) await press.click();
  const open = days(page).locator("section.ui-stack__body");
  await open.waitFor();
  await settled(page);
  return open;
}

/** What an opened line touches: beside it from 1100 px, under it behind "Details",
 * which an open game of the team's staff has in its "More". With nothing but its own
 * page to touch, the way there stands among the day's actions. */
export async function openBeside(page) {
  if (page.viewportSize().width >= 1100) return page.locator("body");
  const details = page.getByRole("button", { name: "Details", exact: true });
  const opened = page.locator("section.ui-stack__body");
  const more = opened.getByRole("button", { name: "More", exact: true });
  const own = opened.getByRole("link", { name: / details$/ });
  await details.or(more).or(own).first().waitFor();
  if (await own.count()) return page.locator("body");
  if (await details.count()) await details.click();
  else {
    await more.click();
    await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  }
  return page.getByRole("dialog");
}

/** Lets what is entering arrive, so a picture and its measures are of the page at rest. */
export const settled = (page) =>
  page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        // One that follows the scroll has no end to wait for.
        .filter(
          (a) =>
            a.timeline instanceof DocumentTimeline &&
            a.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((a) => a.finished),
    ),
  );
