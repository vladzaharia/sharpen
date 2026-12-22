// The small drawings of the page. The build writes them into the document and
// the page's own script draws the same ones again when a state changes. Each
// piece of art stands once in the sprite.
const safe = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const use = (id, box, extra = "") =>
  `<svg viewBox="${box}" aria-hidden="true" focusable="false"${extra}><use href="#${id}"/></svg>`;
const named = (label) =>
  label ? ` role="img" aria-label="${safe(label)}"` : ' aria-hidden="true"';

const line =
  ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

export const icon = (name) =>
  `<s-icon name="${name}" aria-hidden="true">${use(`i-${name}`, "0 0 24 24", line)}</s-icon>`;
export const glyph = (name) =>
  `<s-glyph name="${name}" aria-hidden="true">${use(`glyph-${name}`, "0 0 24 24", line)}</s-glyph>`;
export const crest = (team) =>
  `<s-crest team="${team}" aria-hidden="true">${use(`crest-${team}`, "0 0 160 160")}</s-crest>`;
export const emoji = (name) =>
  `<svg class="e" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><use href="#e-${name}" width="64" height="64"/></svg>`;

export const sweaterId = (team, kit, number, name) =>
  `s-${team}-${kit}-${number}${name ? "-name" : ""}`;
export const sweater = (team, kit, number, { name, label, className } = {}) =>
  `<s-sweater${className ? ` class="${className}"` : ""} team="${team}" kit="${kit}" n="${number}"${named(label)}>${use(sweaterId(team, kit, number, name), "0 0 200 200")}</s-sweater>`;

export const plate = (number, label) =>
  `<s-plate n="${number}"${named(label)}><svg viewBox="0 0 40 40" aria-hidden="true" focusable="false"><path class="s-plate__body" d="M7.2 0H32.8A7.2 7.2 0 0 1 40 7.2V32.8A7.2 7.2 0 0 1 32.8 40H7.2A7.2 7.2 0 0 1 0 32.8V7.2A7.2 7.2 0 0 1 7.2 0Z"/><text class="s-plate__n" x="20" y="28.8" font-size="25">${number}</text></svg></s-plate>`;

/** Every figure keeps its own width, so a changing time does not move. */
export const digits = (value) =>
  Array.from(
    value,
    (c) =>
      `<b data-c="${c}"${/\d/.test(c) ? "" : " data-mark"}><i>${c}</i></b>`,
  ).join("");
export const clock = (value, suffix, id) =>
  `<s-clock${id ? ` id="${id}"` : ""} role="img" aria-label="${value} ${suffix}"><span aria-hidden="true">${digits(value)}</span><small aria-hidden="true">${suffix}</small></s-clock>`;
