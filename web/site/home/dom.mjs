export const $ = (selector, within = document) =>
  within.querySelector(selector);
export const $$ = (selector, within = document) => [
  ...within.querySelectorAll(selector),
];
export const root = document.documentElement;
export const node = (html) => {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
};
export const still = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Leaves nothing behind, and is nothing at all when motion is reduced. */
export const move = (element, frames, options) => {
  if (still() || !element) return;
  element
    .animate(frames, {
      fill: "backwards",
      easing: "cubic-bezier(.2,.8,.2,1)",
      duration: 320,
      ...options,
    })
    .finished.catch(() => {});
};
/** Says it once, so that nobody hears the same words again. */
export const say = (id, text) => {
  const element = document.getElementById(id);
  if (element.textContent !== text) element.textContent = text;
};
