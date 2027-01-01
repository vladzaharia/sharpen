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

/** A scrimmage on the page of its date: the day, whose jersey is open and the
 * lists under the strip.
 * @param {Page} page */
export function scrimmagePage(page) {
  const date = page.locator(".hone-date .hone-choice");
  const jerseys = page.getByRole("group", { name: "Jerseys", exact: true });
  const rows = page.locator(".hone-choice__list").getByRole("listitem");
  const pressed = jerseys.locator("[aria-pressed=true]");
  const day = async () =>
    ((await date.textContent()) ?? "").match(
      /[A-Z][a-z]{2} [A-Z][a-z]{2} \d+(, \d{4})?/,
    )?.[0] ?? "";
  /** The open jersey, or nothing for the whole team. */
  const jersey = async () => {
    await pressed.waitFor();
    return (await pressed.textContent())?.match(/^#(\d+)/)?.[1] ?? "";
  };
  return {
    date,
    jerseys,
    rows,
    day,
    jersey,
    shifts: page.getByRole("list", { name: "Shifts", exact: true }),
    /** @param {string} iso @param {string} [number] */
    async shows(iso, number) {
      await date.filter({ hasText: `${dayName(iso)}, scrimmage` }).waitFor();
      if (number !== undefined) assert.equal(await jersey(), number);
    },
    /** From Reviews: its row among one's own scrimmages, else in the film.
     * @param {string} iso @param {string} [number] */
    async open(iso, number) {
      const film = page.getByRole("list", { name: "Film", exact: true });
      await page
        .getByRole("region", { name: "Scrimmages", exact: true })
        .or(film)
        .getByRole("listitem")
        .filter({ hasText: dayName(iso) })
        .getByRole("button")
        .first()
        .click();
      await this.shows(iso, number);
    },
    /** @param {string} iso */
    async toDate(iso) {
      await date.click();
      await rows
        .filter({ hasText: dayName(iso) })
        .getByRole("button")
        .click();
      await rows.first().waitFor({ state: "hidden" });
      await this.shows(iso);
    },
    /** @param {string} number Nothing is the whole team. */
    async toJersey(number) {
      const press = jerseys.getByRole("button", {
        name: number ? new RegExp(`^#${number}\\b`) : "All",
      });
      await press.click();
      await press.and(page.locator("[aria-pressed=true]")).waitFor();
    },
    /** Which of the lists stands open. @param {string} name */
    async list(name) {
      await page
        .getByRole("group", { name: "Show", exact: true })
        .getByRole("button", { name: new RegExp(`^${name}`) })
        .click();
    },
    /** The row that opens the film at one moment: "Goal 1", "Shift 2".
     * @param {string} moment */
    moment(moment) {
      const [name, n] = moment.split(" ");
      return page
        .getByRole("list", { name: `${name}s`, exact: true })
        .getByRole("button")
        .nth(Number(n) - 1);
    },
  };
}
