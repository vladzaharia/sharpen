import { feel } from "../../../packages/ui/src/feel.ts";
import { $, $$, move, node, root, still } from "./dom.mjs";
import { icon } from "./parts.mjs";

const SETTLE = "cubic-bezier(0.22, 1.1, 0.36, 1)";

const pop = (element) =>
  move(
    element,
    [
      { scale: 0.2, rotate: "-20deg" },
      { scale: 1, rotate: "0deg" },
    ],
    { duration: 480, easing: "cubic-bezier(0.34, 1.45, 0.64, 1)" },
  );

/** A number that rolls to the next one, figure by figure. */
export function roll(element, value) {
  const was = element.dataset.value ?? "";
  if (was === value) return;
  element.dataset.value = value;
  element.innerHTML = `<span class="vh">${value}</span><span aria-hidden="true">${Array.from(value, (c) => `<b><i>${c}</i></b>`).join("")}</span>`;
  if (!was || still()) return;
  const cells = $$("b", element);
  const up = +value >= +was ? 1 : -1;
  let step = 0;
  for (let i = 1; i <= cells.length; i++) {
    const cell = cells.at(-i);
    const before = was.at(-i);
    if (before === cell.textContent) continue;
    const time = {
      duration: 340,
      delay: step++ * 50,
      easing: SETTLE,
      fill: "both",
    };
    cell.firstElementChild.animate(
      [{ translate: `0 ${up * 105}%` }, { translate: "0 0" }],
      time,
    );
    if (before === undefined) continue;
    const ghost = document.createElement("i");
    ghost.className = "was";
    ghost.textContent = before;
    cell.append(ghost);
    ghost
      .animate([{ translate: "0 0" }, { translate: `0 ${-up * 105}%` }], time)
      .finished.then(
        () => ghost.remove(),
        () => {},
      );
  }
}

/** Choices that do not fit side by side stand on one another; an answer
 * gives up its sign first. */
const wordsIn = (element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().width;
};
const SIGN = 27;
const roomy = (slab) => {
  if (!slab.offsetWidth) return;
  slab.removeAttribute("data-tall");
  slab.setAttribute("data-bare", "");
  const spare = Math.min(
    ...$$("button", slab)
      .filter((button) => button.offsetWidth)
      .map((button) => button.clientWidth - 16 - wordsIn(button)),
  );
  slab.toggleAttribute("data-tall", spare < 0);
  slab.toggleAttribute("data-bare", spare >= 0 && spare < SIGN);
};
const sizes = new WeakMap();
const sizeOf = (element) => `${element.offsetWidth} ${element.offsetHeight}`;
// In the next frame: a slab that turns changes its own height.
const sized = new ResizeObserver((entries) => {
  requestAnimationFrame(() => {
    for (const { target } of entries) {
      if (!target.isConnected || sizes.get(target) === sizeOf(target)) continue;
      roomy(target);
      sizes.set(target, sizeOf(target));
    }
  });
});

/** One choice of a few. `pick` sets it; a press also tells `onPick`. */
export function slab(element, onPick) {
  const buttons = $$("button", element);
  const pick = (value) => {
    const at = buttons.findIndex((button) => button.dataset.value === value);
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === at));
    });
    element.toggleAttribute("data-none", at < 0);
    element.toggleAttribute("data-end", at === buttons.length - 1);
    if (at < 0) {
      element.removeAttribute("data-value");
      return;
    }
    element.style.setProperty("--i", at);
    element.dataset.i = at;
    element.dataset.value = value;
  };
  element.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.getAttribute("aria-pressed") === "true") return;
    pick(button.dataset.value);
    feel("tick");
    pop($("s-icon", button));
    onPick(button.dataset.value);
  });
  roomy(element);
  sized.observe(element);
  return pick;
}

let toast;
/** What was just done, with the way back where there is one. */
export function tell(text, undo) {
  toast?.close(true);
  const phone = innerWidth < 768;
  const element = node(
    `<div class="toast" popover="manual"><div>${icon("check")}<span></span>${undo ? '<button type="button">Undo</button>' : ""}</div></div>`,
  );
  $("span", element).textContent = text;
  const under = document
    .elementsFromPoint(innerWidth / 2, innerHeight - 90)
    .map((x) => x.closest("[data-paint]")?.dataset.paint)
    .find(Boolean);
  // White on white would be lost.
  element.toggleAttribute("data-dark", under === "snow");
  const away = phone
    ? `-104% ${innerWidth * 1.04 * Math.tan(Math.PI / 36)}px`
    : "-110% 0";
  let timer;
  const close = (now) => {
    clearTimeout(timer);
    if (toast?.element === element) toast = undefined;
    const gone = () => element.remove();
    if (now === true || still()) return gone();
    element
      .animate([{ translate: "0 0" }, { translate: away }], {
        duration: 160,
        easing: "ease-in",
        fill: "forwards",
      })
      .finished.then(gone, gone);
  };
  const wait = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(close, ms);
  };
  document.body.append(element);
  element.showPopover();
  move(element, [{ translate: away }, { translate: "0 0" }], {
    duration: phone ? 380 : 340,
    easing: SETTLE,
  });
  pop($("s-icon", element));
  // It waits while you are on it.
  for (const kind of ["pointerenter", "focusin"])
    element.addEventListener(kind, () => clearTimeout(timer));
  for (const kind of ["pointerleave", "focusout"])
    element.addEventListener(kind, () => wait(3000));
  if (undo)
    $("button", element).addEventListener("click", () => {
      close(true);
      undo();
      $(".says").textContent = "Undone";
    });
  toast = { element, close };
  $(".says").textContent = undo ? `${text}. Undo is in the message` : text;
  wait(undo ? 8000 : 3500);
}

/** The dialog that is open. */
let front;
/** A closed dialog's step back is still on its way. */
let leaving = false;
/** Puts the focus where it was before the last dialog. */
let settle;

const stand = () =>
  requestAnimationFrame(() => {
    if (front) return;
    history.scrollRestoration = "auto";
    // Somebody quick has gone on to something else by now.
    if (document.activeElement === document.body) settle();
  });
const stepBack = () => {
  leaving = true;
  history.back();
};
addEventListener("popstate", () => {
  if (!leaving) return front?.close("");
  leaving = false;
  const over = history.state?.over;
  // The step was an earlier dialog's: one opened since stays, with its own.
  if (front) {
    if (!over) history.pushState({ over: true }, "");
  } else if (over) stepBack();
  else stand();
});

/** The control pressed last: Safari does not focus a button on a click. */
let pressed;
addEventListener(
  "click",
  (event) => {
    pressed = event.target.closest?.("button, a");
  },
  true,
);

/** Opens a dialog that Back closes too. After it the page stands where it
 * stood, with the focus where it was. */
function open(dialog) {
  const from = pressed ?? document.activeElement;
  document.body.append(dialog);
  dialog.showModal();
  front = dialog;
  // The step back would otherwise go to the part named in the address.
  history.scrollRestoration = "manual";
  history.pushState({ over: true }, "");
  dialog.addEventListener("close", () => {
    if (front === dialog) front = undefined;
    dialog.remove();
    // The picture it was opened from may have gone behind another meanwhile.
    settle = () =>
      (from?.getAttribute?.("aria-hidden") === "true"
        ? $('[aria-hidden="false"]', from.parentElement)
        : from
      )?.focus?.({ preventScroll: true });
    settle();
    if (leaving) return;
    if (history.state?.over) stepBack();
    else stand();
  });
}

/** A question from a template of the page. `ready` gets the open dialog. */
export function ask(id, ready) {
  const template = document.getElementById(id);
  const dialog = node(
    `<dialog class="confirm" aria-labelledby="confirm-title"><form method="dialog" class="confirm__panel" data-paint="${template.dataset.paint}"><h1 id="confirm-title">${template.dataset.title}</h1></form></dialog>`,
  );
  const form = $("form", dialog);
  form.append(template.content.cloneNode(true));
  ready(dialog, form);
  open(dialog);
  move(
    form,
    [
      { translate: "0 36px", scale: 0.96 },
      { translate: "0 0", scale: 1 },
    ],
    { easing: SETTLE },
  );
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close("");
  });
}

/** The pictures of one app, as tall as the window. A wide window has room for all of them. */
export function enlarge(title, pictures, at, onPick) {
  const dialog = node(
    `<dialog class="h-view" aria-labelledby="view-title"><div class="h-view__bar"><h2 id="view-title" tabindex="-1">${title}</h2><button class="btn--icon" type="button" data-zoom aria-pressed="false" aria-label="Zoom">${icon("plus")}</button><button class="btn--icon" type="button" data-shut aria-label="Close">${icon("x")}</button></div><div class="h-view__tabs"><div class="slab" role="group" aria-label="Screens" style="--n:${pictures.length}"><span class="slab__thumb" aria-hidden="true"><i></i></span>${pictures.map(({ name }, i) => `<button type="button" data-value="${i}">${name}</button>`).join("")}</div></div><div class="h-view__room" role="group" aria-label="Pictures">${pictures.map(({ width, height }) => `<img width="${width}" height="${height}">`).join("")}</div></dialog>`,
  );
  const zoom = $("[data-zoom]", dialog);
  const room = $(".h-view__room", dialog);
  const images = [...room.children];
  images.forEach((image, i) => {
    const { src, alt, width, height } = pictures[i];
    image.src = src;
    image.alt = alt;
    image.style.setProperty("--ratio", width / height);
  });
  dialog.toggleAttribute("data-tall", +pictures[0].width < +pictures[0].height);
  const magnify = (on) => {
    dialog.toggleAttribute("data-zoomed", on);
    zoom.setAttribute("aria-pressed", String(on));
    zoom.innerHTML = icon(on ? "minus" : "plus");
    room.tabIndex = on ? 0 : -1;
    if (!on) room.scrollTo(0, 0);
  };
  const show = (i) => {
    magnify(false);
    for (const [k, image] of images.entries())
      image.toggleAttribute("data-on", k === i);
  };
  const other = () => magnify(!dialog.hasAttribute("data-zoomed"));
  show(at);
  open(dialog);
  $("h2", dialog).focus({ preventScroll: true });
  const pick = slab($(".slab", dialog), (value) => {
    show(+value);
    onPick(+value);
  });
  pick(String(at));
  move(
    room,
    [
      { scale: 0.94, opacity: 0 },
      { scale: 1, opacity: 1 },
    ],
    { duration: 240 },
  );
  zoom.addEventListener("click", other);
  for (const [i, image] of images.entries())
    image.addEventListener("click", () => {
      if (!image.hasAttribute("data-on")) {
        show(i);
        onPick(i);
        pick(String(i));
      }
      other();
    });
  $("[data-shut]", dialog).addEventListener("click", () => dialog.close());
  room.addEventListener("click", (event) => {
    if (event.target === room) dialog.close();
  });
}

/** Lights the link of the part you are reading, and calls `then`. */
export function light(links, parts, then) {
  let now;
  const read = () => {
    const line = innerHeight * 0.34;
    const end = scrollY > 0 && innerHeight + scrollY >= root.scrollHeight - 2;
    const at = end
      ? parts.at(-1)
      : parts.findLast((part) => part.getBoundingClientRect().top <= line);
    const id = at?.dataset.chapter;
    if (id === now) return;
    now = id;
    for (const link of links)
      if (link.hash === `#${id}`) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    then();
  };
  addEventListener("scroll", read, { passive: true });
  addEventListener("resize", read);
  read();
}

/** Without a signal the page can be read; what needs one waits, dimmed. */
export function signal() {
  const strip = node(
    `<div class="signal">${icon("wifi-off")}<span role="status"></span><button type="button">Try again</button></div>`,
  );
  const words = $("span", strip);
  const needs = $$('[data-needs="signal"]');
  const paint = () => {
    const off = !navigator.onLine;
    if (off) root.dataset.signal = "off";
    else delete root.dataset.signal;
    for (const link of needs)
      if (off) link.setAttribute("aria-disabled", "true");
      else link.removeAttribute("aria-disabled");
    if (!off) strip.remove();
    else if (!strip.isConnected) $(".h-bar").after(strip);
    words.textContent = off ? "No signal." : "";
  };
  $("button", strip).addEventListener("click", () => {
    paint();
    if (!navigator.onLine) words.textContent = "Still no signal.";
  });
  addEventListener("online", paint);
  addEventListener("offline", paint);
  document.addEventListener("click", (event) => {
    if (event.target.closest?.('[aria-disabled="true"]'))
      event.preventDefault();
  });
  paint();
}
