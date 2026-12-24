import assert from "node:assert/strict";

/** @typedef {import("playwright").Page} Page */

const names = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
/** A date as the page says it, with the year when today stands in another one.
 * @param {string} date */
export const dayName = (date) => {
  const day = names.format(new Date(`${date}T12:00:00Z`)).replace(",", "");
  const year = date.slice(0, 4);
  return year === String(new Date().getFullYear()) ? day : `${day}, ${year}`;
};

/** The scrimmage page: its date, whose evening is open and its film.
 * @param {Page} page */
export function scrimmagePage(page) {
  const date = page.getByRole("button", { name: /^Scrimmage, / });
  const jerseys = page.getByRole("group", { name: "Jersey", exact: true });
  const rows = page
    .getByRole("list", { name: "Scrimmages", exact: true })
    .getByRole("listitem");
  const film = page.getByRole("group", { name: "Film", exact: true });
  const hour = page.getByRole("slider", { name: "Scrimmage", exact: true });
  const pressed = jerseys.locator("[aria-pressed=true]");
  const day = async () =>
    ((await date.getAttribute("aria-label")) ?? "").replace("Scrimmage, ", "");
  /** The open jersey, or nothing for the whole team. */
  const jersey = async () => {
    await pressed.waitFor();
    return (await pressed.getAttribute("data-number")) ?? "";
  };
  return {
    date,
    jerseys,
    rows,
    film,
    hour,
    day,
    jersey,
    shifts: page.getByRole("list", { name: "Shifts", exact: true }),
    /** @param {string} iso @param {string} [number] */
    async shows(iso, number) {
      await page
        .getByRole("button", {
          name: `Scrimmage, ${dayName(iso)}`,
          exact: true,
        })
        .waitFor();
      if (number !== undefined) assert.equal(await jersey(), number);
    },
    /** @param {string} iso */
    async toDate(iso) {
      await date.click();
      await rows
        .getByRole("button", { name: new RegExp(`^${dayName(iso)}\\b`) })
        .click();
      await rows.first().waitFor({ state: "hidden" });
      await this.shows(iso);
    },
    /** @param {string} number Nothing is the whole team. */
    async toJersey(number) {
      const press = number
        ? jerseys.locator(`[data-number="${number}"]`)
        : jerseys.getByRole("button", { name: /Team/ });
      await press.click();
      await jerseys
        .locator(
          `${number ? `[data-number="${number}"]` : ":not([data-number])"}[aria-pressed=true]`,
        )
        .waitFor();
    },
    /** Which of the lists stands open. @param {string} name */
    async list(name) {
      const choice = page
        .getByRole("group", { name: "Moments", exact: true })
        .or(page.getByRole("radiogroup", { name: "Moments", exact: true }))
        .getByRole("radio", { name, exact: true });
      if (await choice.count()) await choice.check();
    },
    /** Plays the film from one of the page's moments, and stops it.
     * @param {string} moment @param {number} at */
    async plays(moment, at) {
      await page.getByRole("button", { name: moment, exact: true }).click();
      await page.waitForFunction(
        (from) =>
          Number(
            document
              .querySelector('.hone-scrim [role="slider"]')
              ?.getAttribute("aria-valuenow"),
          ) >= from,
        Math.floor(at),
      );
      // The hour is there before the film runs.
      await film.getByRole("button", { name: "Pause", exact: true }).click();
      await film.getByRole("button", { name: "Play", exact: true }).waitFor();
      const now = Number(await hour.getAttribute("aria-valuenow"));
      assert.ok(now < at + 15, `${moment} plays from ${at}, not ${now}`);
      return now;
    },
  };
}
