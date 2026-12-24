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
    let queued = false;
    let told;

    const rgba = (color) => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      return pixel.getImageData(0, 0, 1, 1).data;
    };
    // The first solid ground at a point, from what is drawn there outwards.
    const paint = (y) => {
      let node = document.elementFromPoint(24, y) ?? document.body;
      for (; node; node = node.parentElement) {
        const color = getComputedStyle(node).backgroundColor;
        if (rgba(color)[3] > 127) return color;
      }
      return "rgb(0, 0, 0)";
    };
    const read = () => {
      queued = false;
      const inset = probe.offsetHeight;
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
      strip.style.display = inset && under ? "block" : "none";
      if (!inset) return;
      const color = paint(under ? inset + 1 : inset / 2);
      if (under) strip.style.background = color;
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
      if (queued) return;
      queued = true;
      requestAnimationFrame(read);
    };

    addEventListener(
      "scroll",
      (event) => {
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
    ])
      addEventListener(name, later, true);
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
    later();
  };
  if (document.readyState === "loading")
    addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
