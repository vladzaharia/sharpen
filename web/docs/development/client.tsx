import { hydrateRoot } from "react-dom/client";
import { type Gallery, Guide } from "./guide";

function followBookmark() {
  // Fragment-only navigation after hydration stays on this document.
  const target = document.getElementById(location.hash.slice(1));
  if (
    target instanceof HTMLAnchorElement &&
    target.matches(".kit-directory a[data-moved]") &&
    target.origin === location.origin &&
    target.hash === location.hash
  )
    location.replace(target.href);
}

// Filter the server-rendered links in place. Without JavaScript the
// complete directory, source links and old bookmarks still work.
function searchDirectory(directory: HTMLElement) {
  const search = directory.querySelector("search");
  const input = search?.querySelector("input");
  const count = search?.querySelector("output");
  const empty = search?.querySelector("div");
  if (!search || !input || !count || !empty) return;
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[\s_\p{Dash_Punctuation}]/gu, "");
  const sections = [...directory.querySelectorAll("section")].map(
    (section) => ({
      section,
      heading: normalize(section.querySelector("h2")?.textContent ?? ""),
      items: [...section.querySelectorAll("li")].map((item) => ({
        item,
        name: normalize(item.textContent ?? ""),
        alternatives: item.dataset.terms?.split(",").map(normalize) ?? [],
      })),
    }),
  );
  const update = () => {
    const term = normalize(input.value);
    let total = 0;
    for (const { section, heading, items } of sections) {
      const before = total;
      const group = heading.includes(term);
      for (const { item, name, alternatives } of items) {
        item.hidden =
          !group &&
          !name.includes(term) &&
          !alternatives.some((entry) => entry.includes(term));
        if (!item.hidden) total++;
      }
      section.hidden = total === before;
    }
    empty.hidden = total > 0;
    count.value = !term
      ? ""
      : total === 1
        ? "1 component"
        : `${total} components`;
  };
  const clear = () => {
    input.value = "";
    update();
  };
  empty.querySelector("button")?.addEventListener("click", () => {
    clear();
    input.focus();
  });
  // A fragment change can be delivered after the reader has already started
  // a new search at that destination. Keep the newer query.
  let searchedAt = location.hash;
  input.addEventListener("input", () => {
    searchedAt = location.hash;
    update();
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (
      event.key === "Enter" &&
      !event.repeat &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      normalize(input.value)
    ) {
      const matches = directory.querySelectorAll<HTMLAnchorElement>(
        "li:not([hidden]) > a",
      );
      if (matches.length === 1) {
        event.preventDefault();
        matches[0]?.click();
      }
    }
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  });
  document.querySelector("#contents")?.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) clear();
  });
  addEventListener("hashchange", () => {
    const target = document.getElementById(location.hash.slice(1));
    if (
      input.value &&
      searchedAt !== location.hash &&
      target &&
      directory.contains(target)
    ) {
      clear();
      target.scrollIntoView();
    }
  });
  addEventListener("pageshow", update);
  update();
  input.disabled = false;
}

// The browser can land on a bookmark before the examples measure their
// containers. In engines without scroll anchoring a new row count can then
// move it under the header. Keep the reader's starting position only until
// they move, interact with the article or navigate elsewhere.
function keepBookmark(root: HTMLElement) {
  let target: Element | null = null;
  let position = 0;
  let pageTop = 0;
  const events = new AbortController();
  const stop = () => {
    observer.disconnect();
    events.abort();
  };
  const moved = (heading: Element, top: number) => {
    if (scrollY === position) return false;
    if (scrollY === 0 && document.documentElement.scrollHeight > innerHeight)
      return true;
    // A reader can scroll in the same frame as a reflow. Only attribute
    // movement to the layout up to the distance the bookmark itself moved.
    const shift = Math.abs(scrollY + top - pageTop);
    if (shift > 1 && Math.abs(scrollY - position) <= shift + 1) return false;
    // WebKit can finish native fragment alignment after pageshow.
    const padding = getComputedStyle(document.documentElement).scrollPaddingTop;
    const margin = getComputedStyle(heading).scrollMarginTop;
    const aligned =
      (Number.parseFloat(padding) || 0) + Number.parseFloat(margin);
    return Math.abs(top - aligned) > 1;
  };
  const observer = new ResizeObserver(() => {
    if (!target?.matches(":target")) return stop();
    const next = target.getBoundingClientRect().top;
    const offset = scrollY + next;
    // Font loading can also trigger a native adjustment. Leave it alone if
    // the heading is still visible below the sticky header.
    const edge =
      document.querySelector(".top")?.getBoundingClientRect().bottom ?? 0;
    if (next < edge || next >= innerHeight) {
      if (moved(target, next)) return stop();
      target.scrollIntoView({ behavior: "instant" });
    }
    position = scrollY;
    pageTop = offset;
  });
  // In WebKit, pageshow can run between the grid reflow and the browser's
  // final fragment scroll. Wait for the heading to arrive before tracking it.
  const track = () => {
    if (target) {
      // A scrollbar or assistive technology can reach the old end before
      // a later reflow makes it indistinguishable from clamping.
      if (moved(target, target.getBoundingClientRect().top)) stop();
      return;
    }
    const heading = root.querySelector(":target");
    if (!heading) return;
    const top = heading.getBoundingClientRect().top;
    if (top < 0 || top >= innerHeight) return;
    target = heading;
    position = scrollY;
    pageTop = scrollY + top;
    observer.observe(root);
  };
  addEventListener(
    "pageshow",
    () => {
      addEventListener("scroll", track, { signal: events.signal });
      track();
    },
    { once: true, signal: events.signal },
  );
  for (const type of [
    "pointerdown",
    "click",
    "keydown",
    "wheel",
    "touchstart",
    "resize",
    "hashchange",
    "pagehide",
  ])
    addEventListener(type, stop, {
      capture: true,
      passive: true,
      signal: events.signal,
    });
}

export function hydrate({
  examples,
  previews,
}: Pick<Gallery, "examples" | "previews">) {
  const root = document.getElementById("ui-examples");
  if (!root) return;
  if (location.hash) keepBookmark(root);
  const directory = document.querySelector<HTMLElement>(".kit-directory");
  if (directory) {
    searchDirectory(directory);
    addEventListener("hashchange", followBookmark);
  }
  // Reuse static source text and the link resolved by the Guide host.
  const sources = Object.fromEntries(
    Array.from(
      root.querySelectorAll<HTMLElement>("code[data-source]"),
      (code) => [code.dataset.source, code.textContent ?? ""],
    ),
  );
  const link = root.querySelector<HTMLAnchorElement>("a[data-related]");
  const related = link
    ? { href: link.getAttribute("href") ?? "", file: link.textContent ?? "" }
    : undefined;
  hydrateRoot(root, <Guide {...{ examples, previews, sources, related }} />);
}
