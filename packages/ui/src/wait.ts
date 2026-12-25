import { unseen, whileSeen } from "./motion.js";

/** One wait may pass through several hands: the page before any script, the app, the place, the
 * reads. Each draws the same banner, and all of them keep the time at which the first one began. */
type Wait = { since: number; said?: string };
let wait: Wait | undefined;
let standing = 0;
let leaving: { wait: Wait; end(): void } | undefined;

/** As long as a wait goes unseen, in `states.css`. */
const UNSEEN_MS = 200;
const LEAVE_MS = 220;

const now = () => Number(document.timeline?.currentTime ?? 0);
const movesOf = (banner: Element) =>
  banner.getAnimations?.({ subtree: true }) ?? [];

/** The words of the wait that is under way. */
export const waitSays = () => wait?.said;

/** How long the banner of the wait that is under way still goes unseen. */
export const unseenFor = () =>
  Math.max(0, UNSEEN_MS - (wait ? now() - wait.since : 0));

/** Takes over from the banner that the document arrived with. Call it before the page is drawn. */
export function adoptWait(root: Element) {
  const banner = root.querySelector(".pending--page");
  const first = banner && movesOf(banner)[0];
  if (first) wait = { since: Number(first.startTime ?? now()) };
}

/** Ends a wait taken over from the document that no banner went on with. Call it once the first
 * drawing is in. */
export function settleWait() {
  if (wait && wait.said === undefined) wait = undefined;
}

/** A banner goes on where the last one was. The one that nobody follows leaves, and the page comes
 * out from under it. */
export function joinWait(banner: HTMLElement) {
  // In a pane only the line runs: that is no page's wait.
  if (!banner.querySelector(".pending__slab")?.getClientRects().length) return;
  if (leaving) {
    wait = leaving.wait;
    leaving.end();
  }
  wait ??= { since: now() };
  // A wait says each place once, and the next place anew.
  const name = banner.querySelector(".sr-only")?.textContent ?? "";
  if (wait.said === name) banner.setAttribute("aria-live", "off");
  else banner.removeAttribute("aria-live");
  wait.said = name;
  standing++;
  for (const move of movesOf(banner)) move.startTime = wait.since;
  return () => {
    standing--;
    const own = wait;
    const seen = own && now() - own.since > UNSEEN_MS && !unseen();
    const take = seen ? measure(banner) : undefined;
    queueMicrotask(() => {
      if (standing || wait !== own) return;
      wait = undefined;
      if (own && take?.width) leave(take, own);
    });
  };
}

function measure(banner: HTMLElement) {
  const { left, top, width } = banner.getBoundingClientRect();
  const slab = banner.querySelector(".pending__slab") ?? banner;
  const style = getComputedStyle(slab);
  const painted = style.clipPath !== "none";
  return {
    left,
    top,
    width,
    /** Where the slab ends at the left. */
    foot: slab.getBoundingClientRect().bottom,
    rise: painted ? width * Number(style.getPropertyValue("--tan")) : 0,
    painted,
    copy: () => {
      const copy = banner.cloneNode(true) as HTMLElement;
      for (const name of ["role", "aria-busy", "aria-live"])
        copy.removeAttribute(name);
      return copy;
    },
  };
}

/** The ground around the slab parts along its cut, and the slab is the page's own from then on. The
 * page is there already and answers: this only lies above it. */
function leave(from: ReturnType<typeof measure>, own: Wait) {
  const { left, top, width, foot, rise, painted } = from;
  const cover = document.createElement("div");
  cover.className = "pending-leave";
  cover.setAttribute("aria-hidden", "true");
  cover.style.left = `${left}px`;
  cover.style.width = `${width}px`;
  const slab = from.copy();
  slab.style.top = `${top}px`;
  const moves: Animation[] = [];
  const move = (
    element: Element | null,
    to: Keyframe,
    timing?: KeyframeAnimationOptions,
  ) => {
    if (element)
      moves.push(
        element.animate([{}, to], {
          duration: LEAVE_MS,
          easing: "cubic-bezier(0.45, 0, 0.2, 1)",
          fill: "both",
          ...timing,
        }),
      );
  };
  const half = { duration: LEAVE_MS / 2, easing: "linear" };
  /** One line of words at a time: the banner's own go before the page's are seen. */
  const fade = (words: Element, all: Element) => {
    move(words.querySelector(".pending__name"), { opacity: 0 }, half);
    move(all, { opacity: 0 }, { ...half, delay: LEAVE_MS / 3 });
  };
  const end = () => {
    for (const one of moves) one.cancel();
    cover.remove();
    release();
    if (leaving?.end === end) leaving = undefined;
  };
  const release = whileSeen(end);
  if (painted) {
    // The page's own slab is under this one, so this one only has to give up its words.
    const held = document
      .elementFromPoint(left + width / 2, (Math.max(top, 0) + foot) / 2)
      ?.closest("[data-paint]");
    const [head, rest] = [document.createElement("div"), from.copy()];
    head.className = "pending-leave__head";
    head.style.height = `${top + rise}px`;
    head.style.clipPath = `polygon(0 0, 100% 0, 100% calc(100% - ${rise}px), 0 100%)`;
    slab.querySelector(".pending__cut")?.remove();
    rest.classList.add("pending-leave__rest");
    rest.querySelector(".pending__slab")?.remove();
    rest.style.top = `${foot - rise}px`;
    rest.style.paddingTop = `${rise}px`;
    rest.style.clipPath = `polygon(0 ${rise}px, 100% 0, 100% 100%, 0 100%)`;
    for (const part of [rest, head, slab]) cover.appendChild(part);
    document.body.appendChild(cover);
    const up = { transform: `translateY(${-foot}px)` };
    move(rest, { transform: `translateY(calc(100vh - ${foot - rise}px))` });
    move(head, up);
    if (held) fade(slab, slab);
    else move(slab, up);
  } else {
    cover.classList.add("pending-leave--calm");
    cover.appendChild(slab);
    document.body.appendChild(cover);
    fade(slab, cover);
  }
  // The line goes on running where it was.
  for (const run of movesOf(cover))
    if (!moves.includes(run)) run.startTime = own.since;
  leaving = { wait: own, end };
  Promise.all(moves.map((one) => one.finished)).then(end, () => {});
}
