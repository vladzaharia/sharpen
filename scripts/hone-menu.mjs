// @ts-check
import assert from "node:assert/strict";
import { closeAccount, openAccount } from "./account-controls.mjs";

/** On the bar of a phone; wider, in the side's group of games.
 * @param {import("playwright").Page} page */
async function toCalendar(page) {
  const places = page.getByRole("navigation", { name: "Places" });
  // In the side its name ends with a count.
  const link = places.getByRole("link", { name: /^Calendar/ });
  const games = places.getByRole("button", { name: "Games", expanded: false });
  await link.or(games).first().waitFor();
  if (!(await link.isVisible())) await games.click();
  await link.click();
}

/** The goalie switch stands in the account, over whichever page is open.
 * @param {import("playwright").Page} page */
export async function openGoalie(page) {
  const panel = await openAccount(page);
  const toggle = panel.getByRole("switch", {
    name: "Hone+ for Goalies",
    exact: true,
  });
  await toggle.waitFor();
  return toggle;
}

/** Saved over the calendar, where no film is being read.
 * @param {import("playwright").Page} page @param {boolean} on */
export async function setGoalie(page, on) {
  await toCalendar(page);
  await page.getByRole("heading", { name: "Calendar", level: 1 }).waitFor();
  const toggle = await openGoalie(page);
  assert.equal(await toggle.isChecked(), !on);
  if (on) {
    await toggle.focus();
    await toggle.press("Space");
  } else {
    // The name is part of the switch.
    await toggle.getByText("Hone+ for Goalies", { exact: true }).click();
  }
  await toggle
    .and(page.locator(`[aria-checked="${on}"]:not([aria-busy="true"])`))
    .waitFor();
  await closeAccount(page);
}

/** @param {import("playwright").Page} page @param {string} destination */
export async function visitHone(page, destination) {
  // In the side training is a folded group, headed Hone+ where the team has it;
  // on a phone its places stand in Everything.
  const link = page.getByRole("link", { name: destination, exact: true });
  const places = page.getByRole("navigation", { name: "Places" });
  const everything = places.getByRole("button", { name: "Everything" });
  const training = places.getByRole("button", {
    name: /^(Training|(Hone\+ )*Hone\+)/,
    expanded: false,
  });
  await link.first().or(everything).or(training).first().waitFor();
  if (!(await link.first().isVisible()))
    await ((await everything.isVisible()) ? everything : training).click();
  await link.first().click();
}

/** The coaching home: the Overview of "Hone+", or "Training" without it.
 * @param {import("playwright").Page} page @param {"Hone+" | "Training"} name */
export async function hubHeading(page, name) {
  await page
    .locator(".hone-home")
    .getByRole("heading", {
      name: name === "Hone+" ? "Overview" : name,
      level: 1,
      exact: true,
    })
    .waitFor();
}

/** From the home to a part of Hone: a tool that stands open on it, or a door of
 * "Film and reviews" or of the drill library.
 * @param {import("playwright").Page} page @param {string} name */
export async function openDoor(page, name) {
  // With Hone+ every place stands in the menu.
  if (await page.locator(".hone-overview").count())
    return visitHone(page, name);
  const tools = page.locator(".hone-home__tools");
  /** @param {string} tool */
  const tool = (tool) => tools.getByRole("button", { name: tool, exact: true });
  // Without Hone+ it stands alone in the side pane, outside the tools.
  const library = page.getByRole("button", {
    name: "Drills",
    exact: true,
  });
  await library.waitFor();
  if (await tool(name).isVisible()) return tool(name).click();
  if (await tool("Film and reviews").isVisible()) {
    await tool("Film and reviews").click();
    const door = room(page, "Film and reviews").getByRole("button", {
      name,
      exact: true,
    });
    await room(page, "Film and reviews").waitFor();
    if (await door.isVisible()) return door.click();
    await room(page, "Film and reviews")
      .getByRole("button", { name: "Close", exact: true })
      .click();
  }
  await library.click();
  await drillLibrary(page).getByRole("button", { name, exact: true }).click();
}

/** A sheet of the home, or a named part of the page where a pane stands beside it.
 * @param {import("playwright").Page} page @param {string} name */
const room = (page, name) =>
  page.getByRole("dialog", { name }).or(page.getByRole("region", { name }));

/** What the staff keep beside the drills: film, findings and reviews.
 * @param {import("playwright").Page} page */
export const filmPlace = (page) => room(page, "Film and reviews");

/** The open drill library: a sheet, or a named part of the page where the frame has a
 * pane beside it. @param {import("playwright").Page} page */
export const drillLibrary = (page) => room(page, "Drills");

/** A drill's row in the library, by its title; the row's plan button is another.
 * @param {import("playwright").Page} page @param {string} title */
export const drillRow = (page, title) =>
  page.getByRole("list", { name: "Drills", exact: true }).getByRole("button", {
    name: new RegExp(`^${title}(?! in my plan)(?: |$)`),
  });

/** A session's or a skill's row in the library: its title, then what it holds.
 * @param {import("playwright").Page} page @param {"Sessions" | "Skills"} list @param {string} title */
export const libraryRow = (page, list, title) =>
  page
    .getByRole("list", { name: list, exact: true })
    .getByRole("button", { name: new RegExp(`^${title}(?: |$)`) });

/** The workouts' own place: its four lists under the menu's word, and the workout it offers.
 * @param {import("playwright").Page} page */
export async function workoutsPlace(page, offered = "") {
  await page
    .getByRole("navigation", { name: "Workouts", exact: true })
    .getByRole("radio", { name: "Workouts", exact: true, checked: true })
    .waitFor();
  await page
    .getByRole("heading", { name: "TrainAway Training", level: 1, exact: true })
    .waitFor();
  await (offered
    ? page.getByText(offered, { exact: true })
    : page.locator(".hone-workouts__said").first()
  ).waitFor();
}

/** A list's heading and how many it holds.
 * @param {import("playwright").Page} page @param {string} name @param {number | string} count */
export const counted = (page, name, count) =>
  page
    .locator(".ui-group__head")
    .filter({ has: page.getByRole("heading", { name, exact: true }) })
    .getByText(String(count), { exact: true })
    .waitFor();

/** One set's tile in the running workout.
 * @param {import("playwright").Page} page @param {number} set @param {string} title */
export const setTile = (page, set, title) =>
  page
    .locator(".hone-workout__tiles button")
    .and(
      page.getByRole("button", { name: new RegExp(`^Set ${set}, ${title}`) }),
    );

/** Marks the set that is on as done, having read that it is the one named.
 * @param {import("playwright").Page} page @param {number} set @param {string} title */
export async function setDone(page, set, title) {
  await setTile(page, set, title)
    .and(page.locator('[aria-current="step"]'))
    .waitFor();
  await page.getByRole("button", { name: "Set done", exact: true }).click();
}

/** One of the actions that stand behind the running workout's More.
 * @param {import("playwright").Page} page @param {string} name */
export async function inMore(page, name) {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page
    .locator(".hone-workout__more")
    .getByRole("button", { name, exact: true })
    .click();
}

/** Waits for the keyboard to stand on the button that says this.
 * @param {import("playwright").Page} page @param {string} name */
export const focusOn = (page, name) =>
  page.waitForFunction(
    (said) => document.activeElement?.textContent?.trim() === said,
    name,
  );

/** Puts one exercise into the workout from its picker: a sheet, or the side of a wide screen.
 * @param {import("playwright").Page} page @param {string} title */
export async function addExercise(page, title) {
  await page.getByRole("button", { name: "Add exercise", exact: true }).click();
  const picker = page
    .getByRole("dialog", { name: "Add exercise", exact: true })
    .or(page.getByRole("region", { name: "Add exercise", exact: true }));
  await picker.getByRole("searchbox").fill(title);
  await picker
    .getByRole("button", { name: `Add ${title}`, exact: true })
    .click();
  await picker.waitFor({ state: "detached" });
}

/** Where the main action sits in the page, so that a saved press can be shown not to move it.
 * @param {import("playwright-core").Page} page */
export const mainPlace = (page) =>
  page.locator(".hone-workout__main .button").evaluate((button) => {
    const box = button.getBoundingClientRect();
    return [box.x + scrollX, box.y + scrollY, box.width, box.height].map(
      Math.round,
    );
  });

/** At 360 by 640 the main action can be brought into view, and nothing lies over a control of the
 * workout. The window is put back as it was.
 * @param {import("playwright-core").Page} page @param {string} state */
export async function reached(page, state) {
  const size = page.viewportSize();
  // What was closed takes the touches until it is gone.
  await page.waitForFunction(() => !document.querySelector(".layer-leaving"));
  const place = await mainPlace(page);
  await page.setViewportSize({ width: 360, height: 640 });
  // A sheet on its way out still takes every touch for a moment.
  await page.waitForFunction(() => !document.querySelector(".layer-leaving"));
  const covered = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".hone-workout__main button, .hone-workout__small button, .hone-workout__tiles button",
      ),
    ]
      .filter((button) => {
        button.scrollIntoView({ block: "center", inline: "nearest" });
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return !button.contains(hit);
      })
      .map((button) => button.getAttribute("aria-label") ?? button.textContent),
  );
  assert.deepEqual(covered, [], `${state}: a control is covered`);
  assert.equal(await page.locator(".hone-workout__main .button").count(), 1);
  if (size) await page.setViewportSize(size);
  // The page is drawn wide again a moment after the window is.
  await page.waitForFunction(
    ([x, y]) => {
      const box = document
        .querySelector(".hone-workout__main .button")
        ?.getBoundingClientRect();
      return (
        !!box &&
        Math.abs(box.x + scrollX - x) <= 1 &&
        Math.abs(box.y + scrollY - y) <= 1
      );
    },
    [place[0], place[1]],
  );
}
