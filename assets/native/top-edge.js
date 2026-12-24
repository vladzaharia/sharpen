// Added by the iOS and Android apps to every page, whose web view reaches the top of the screen.
// It tells the app whether the paint under the clock is light or dark, and keeps scrolled text out
// from under it. It does nothing where the top inset is 0.
(() => {
  if (window.top !== window) return;
  const start = () => {
    const box = (css) => {
      const node = document.createElement("div");
      node.setAttribute("aria-hidden", "true");
      node.style.cssText = `position:fixed;top:0;left:0;pointer-events:none;height:env(safe-area-inset-top,0px);${css}`;
      return document.documentElement.appendChild(node);
    };
    const probe = box("width:0;visibility:hidden");
    const strip = box("right:0;z-index:2147483647;display:none");
    strip.id = "sharpen-top-edge";
    const pixel = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const scrolled = new Set();
    // A read forces layout, so it waits its turn: at most one in this many milliseconds.
    const pause = 150;
    let inset = 0;
    let timer;
    let last = -pause;
    // True while the phone's own player shows a film; element full screen is asked of the document.
    let playing = false;
    let told;

    const rgba = (color) => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      return pixel.getImageData(0, 0, 1, 1).data;
    };
    // The first solid ground at a point, from what is drawn there outwards.
    const ground = (x, y) => {
      let node = document.elementFromPoint(x, y) ?? document.body;
      for (; node; node = node.parentElement) {
        const color = getComputedStyle(node).backgroundColor;
        if (rgba(color)[3] > 127) return { node, color };
      }
      return { node: document.documentElement, color: "rgb(0, 0, 0)" };
    };
    // Columns side by side have their own grounds, so the strip takes each one's colour.
    const grounds = (y) => {
      const stops = [];
      let from = 0;
      for (let count = 0; from < innerWidth && count < 6; count++) {
        const { node, color } = ground(Math.min(from + 24, innerWidth - 1), y);
        const to = Math.max(node.getBoundingClientRect().right, from + 48);
        stops.push(`${color} ${from}px ${to}px`);
        from = to;
      }
      return `linear-gradient(to right, ${stops.join(", ")})`;
    };
    const full = () =>
      playing || document.fullscreenElement || document.webkitFullscreenElement;
    const read = () => {
      timer = undefined;
      if (!inset || full()) return;
      last = performance.now();
      let under = false;
      for (const node of scrolled) {
        const top =
          node === document.scrollingElement
            ? 0
            : node.getBoundingClientRect().top;
        if (
          node.isConnected &&
          node.scrollTop > 2 &&
          top < inset &&
          node.clientHeight > 0
        )
          under = true;
        else scrolled.delete(node);
      }
      strip.style.display = under ? "block" : "none";
      if (under) strip.style.background = grounds(inset + 1);
      const { color } = ground(24, under ? inset + 1 : inset / 2);
      const [red, green, blue] = rgba(color);
      const tone =
        0.299 * red + 0.587 * green + 0.114 * blue > 140 ? "light" : "dark";
      if (tone === told) return;
      const app =
        window.sharpenTop ?? window.webkit?.messageHandlers?.sharpenTop;
      if (!app) return;
      told = tone;
      app.postMessage(tone);
    };
    const later = () => {
      if (!inset || timer !== undefined || full()) return;
      timer = setTimeout(read, Math.max(0, last + pause - performance.now()));
    };
    // The inset is told by the probe's size, so a page without one is never measured.
    new ResizeObserver(([entry]) => {
      inset = entry.contentRect.height;
      if (!inset) strip.style.display = "none";
      later();
    }).observe(probe);

    addEventListener(
      "scroll",
      (event) => {
        if (!inset) return;
        const node =
          event.target === document ? document.scrollingElement : event.target;
        if (node.scrollTop > 2) scrolled.add(node);
        later();
      },
      { capture: true, passive: true },
    );
    for (const name of [
      "resize",
      "load",
      "transitionend",
      "animationend",
      "fullscreenchange",
      "webkitfullscreenchange",
    ])
      addEventListener(name, later, true);
    // A video's own full screen does not bubble.
    for (const [name, on] of [
      ["webkitbeginfullscreen", true],
      ["webkitendfullscreen", false],
    ])
      addEventListener(
        name,
        () => {
          playing = on;
          later();
        },
        true,
      );
    addEventListener("pageshow", () => {
      told = undefined;
      later();
    });
    new MutationObserver(later).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    new MutationObserver(later).observe(document.documentElement, {
      attributes: true,
    });
  };
  if (document.readyState === "loading")
    addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
