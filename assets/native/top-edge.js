// Added by the iOS and Android apps to every page, whose web view reaches the top of the screen.
// It tells the app whether the paint under the clock is light or dark, keeps scrolled text out
// from under it, and lays one dark strip where light and dark columns stand side by side. It does nothing where the top inset is 0.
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
    // The film in the phone's own player; element full screen is asked of the document.
    let playing;
    let told;

    const rgba = (color) => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      return pixel.getImageData(0, 0, 1, 1).data;
    };
    // What a layer paints at a point. Around a modal dialog that is its backdrop.
    const paint = (node, x, y) => {
      if (node.matches(":modal")) {
        const box = node.getBoundingClientRect();
        if (x < box.left || x > box.right || y < box.top || y > box.bottom)
          return getComputedStyle(node, "::backdrop").backgroundColor;
      }
      return getComputedStyle(node).backgroundColor;
    };
    // A card only lies in its column, whose own ground shows beside it, so it is not the ground.
    const card = (node) => {
      const column =
        node.closest(
          "dialog, [role=dialog], .shell-bar, .shell-shell__places, .shell-shell__main, .shell-shell__side",
        ) ?? document.body;
      return (
        node.getBoundingClientRect().width <
        column.getBoundingClientRect().width - 2
      );
    };
    // The ground at a point: every layer down to the first solid one, laid over each other,
    // so a scrim is not painted a second time and nothing shows through. Controls are not ground.
    const ground = (x, y) => {
      const layers = [];
      for (const node of document.elementsFromPoint(x, y)) {
        if (
          node.closest("button, a, input, select, textarea, [role=button]") ||
          card(node)
        )
          continue;
        const color = paint(node, x, y);
        const alpha = rgba(color)[3];
        if (!alpha) continue;
        layers.unshift({ node, color });
        if (alpha === 255) break;
      }
      // Beneath all of them lies the page's canvas, which a modal dialog hides from the hit test.
      pixel.fillStyle = "#000";
      pixel.fillRect(0, 0, 1, 1);
      for (const node of [document.documentElement, document.body]) {
        pixel.fillStyle = getComputedStyle(node).backgroundColor;
        pixel.fillRect(0, 0, 1, 1);
      }
      for (const { color } of layers) {
        pixel.fillStyle = color;
        pixel.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue] = pixel.getImageData(0, 0, 1, 1).data;
      return {
        nodes: layers.map((layer) => layer.node),
        rgb: [red, green, blue],
        color: `rgb(${red}, ${green}, ${blue})`,
      };
    };
    const light = ([red, green, blue]) =>
      0.299 * red + 0.587 * green + 0.114 * blue > 140;
    // Columns side by side have their own grounds, so each is read by itself.
    const grounds = (y) => {
      const stops = [];
      let from = 0;
      for (let count = 0; from < innerWidth && count < 6; count++) {
        const { nodes, rgb, color } = ground(
          Math.min(from + 24, innerWidth - 1),
          y,
        );
        // A dialog's backdrop runs past the dialog's own box.
        const ends = nodes
          .filter((node) => !node.matches(":modal"))
          .map((node) => node.getBoundingClientRect().right);
        const to = Math.max(Math.min(innerWidth, ...ends), from + 48);
        stops.push({ rgb, color, from, to });
        from = to;
      }
      return stops;
    };
    // A film taken out of the page takes its full screen with it.
    const full = () =>
      playing?.isConnected ||
      document.fullscreenElement ||
      document.webkitFullscreenElement;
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
      const stops = grounds(under ? inset + 1 : inset / 2);
      // The bar has one colour of signs. Where its grounds differ in tone, no colour reads on
      // all of them, so the whole strip takes the menu's black and the signs are light.
      const first = light(stops[0].rgb);
      // A phone held upright has one column, whatever small thing stands in its corner.
      const mixed =
        innerWidth >= 600 && stops.some((stop) => light(stop.rgb) !== first);
      strip.style.display = under || mixed ? "block" : "none";
      if (mixed)
        strip.style.background = stops.find((stop) => !light(stop.rgb)).color;
      else if (under)
        strip.style.background = `linear-gradient(to right, ${stops
          .map((stop) => `${stop.color} ${stop.from}px ${stop.to}px`)
          .join(", ")})`;
      const tone = first && !mixed ? "light" : "dark";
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
      if (!inset) {
        strip.style.display = "none";
        // The app has put its own signs back, so the next tone is news to it.
        told = undefined;
      }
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
        (event) => {
          playing = on ? event.target : undefined;
          later();
        },
        true,
      );
    // A stylesheet or picture that arrives does not bubble to the window.
    document.addEventListener("load", later, true);
    matchMedia("(prefers-color-scheme: dark)").addEventListener(
      "change",
      later,
    );
    addEventListener("pageshow", () => {
      told = undefined;
      later();
    });
    // Only what can change the paint; a progress value or a label cannot.
    const watched = {
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "hidden",
        "open",
        "data-state",
        "data-theme",
      ],
    };
    new MutationObserver(later).observe(document.body, {
      ...watched,
      subtree: true,
      childList: true,
    });
    new MutationObserver(later).observe(document.documentElement, watched);
  };
  if (document.readyState === "loading")
    addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
