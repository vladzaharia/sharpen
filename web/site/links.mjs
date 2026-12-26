// The bar's places and the foot, drawn once for the home page, Hone+ and the
// guides. Both come from the one list in src/core/site-links.ts.
import { footLinks, PLACES } from "../../src/core/site-links.ts";
import { icon } from "./home/parts.mjs";

const links = (kind, current) =>
  PLACES.map(
    ({ path, label }) =>
      `<a class="${kind}" href="${path}"${path === current ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");

/** The places in the bar itself. */
export const places = (current) => links("h-bar__link h-bar__place", current);
/** The same places as rows of the menu, for a bar without room. */
export const placeRows = (current) => links("menu__row h-menu__place", current);
export const more = `<button class="h-bar__more" type="button" popovertarget="h-menu" aria-label="Menu">${icon("menu")}</button>`;

export const foot = `<footer class="h-foot">${footLinks()
  .map(({ href, label }) => `<a href="${href}">${label}</a>`)
  .join("")}<a href="#top">Back to top${icon("arrow-up")}</a></footer>`;
