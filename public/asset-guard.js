// A hashed file that 404s means the page and the files came from different builds; a reload loads a
// matching page. Three tries, after 0, 4 and 12 seconds, counted in the session store for two minutes.
(() => {
  const waits = [0, 4000, 12000];
  const typed = new Set();
  let going = false;
  let shown = false;
  // Typing that a reload would throw away without the browser saying a word.
  addEventListener(
    "input",
    (event) => {
      if (event.target && event.target.type !== "search")
        typed.add(event.target);
    },
    true,
  );
  addEventListener(
    "submit",
    (event) => {
      for (const field of typed)
        if (field.form === event.target) typed.delete(field);
    },
    true,
  );
  const unsaved = () =>
    [...typed].some((field) => field.isConnected && field.value !== "");
  // How many reloads this tab had lately, counting this one in; null where nothing can be kept.
  const count = () => {
    try {
      const [n, at] = String(sessionStorage.getItem("asset-reload")).split(" ");
      const had = Date.now() - Number(at) < 120000 ? Number(n) : 0;
      if (had < waits.length)
        sessionStorage.setItem("asset-reload", `${had + 1} ${Date.now()}`);
      return had;
    } catch {
      return null;
    }
  };
  // The scene stands over the page. Its files have fixed addresses, so every build has them.
  const show = (name) => {
    if (shown) return;
    if (!document.body) {
      addEventListener("DOMContentLoaded", () => show(name));
      return;
    }
    shown = true;
    let left = 3;
    const ready = () => {
      if (--left) return;
      const cover = document.createElement("div");
      cover.className = "er-cover er-cover--guard";
      cover.innerHTML = globalThis.GuardScenes[name];
      cover.addEventListener("click", (event) => {
        if (event.target.closest("[data-reload]")) location.reload();
      });
      const app = document.getElementById("root");
      if (app) app.inert = true;
      document.body.appendChild(cover);
      globalThis.ErrorPages.mount(cover.firstElementChild);
    };
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = "/scenes.css";
    sheet.onload = ready;
    document.head.appendChild(sheet);
    for (const src of ["/scenes.js", "/asset-scenes.js"]) {
      const script = document.createElement("script");
      script.src = src;
      script.onload = ready;
      document.head.appendChild(script);
    }
  };
  // Without a signal the files are not gone, and a reload would leave the browser's own "no internet".
  // A page that stands says so itself; one that never began is loaded when the signal is back.
  const away = () => {
    if (navigator.onLine !== false) return false;
    if (document.readyState !== "complete")
      addEventListener("online", () => unsaved() || location.reload());
    return true;
  };
  // True when a reload is on its way.
  const heal = () => {
    if (going) return true;
    if (away()) return false;
    const had = unsaved() ? null : count();
    if (had === waits.length) {
      show("broke");
      return false;
    }
    if (had === null) {
      show("update");
      return false;
    }
    going = true;
    if (!waits[had]) location.reload();
    else {
      show("update");
      // Typing that began during the wait is kept: the scene waits for the press.
      setTimeout(() => unsaved() || location.reload(), waits[had]);
    }
    return true;
  };
  addEventListener(
    "error",
    (event) => {
      const element = event.target;
      if (
        !element ||
        (element.tagName !== "SCRIPT" && element.tagName !== "LINK")
      )
        return;
      const url = new URL(element.src || element.href, location.href);
      if (url.origin === location.origin && url.pathname.startsWith("/assets/"))
        heal();
    },
    true,
  );
  // Only a reload takes the import's place; otherwise the router's own recovery runs.
  addEventListener("vite:preloadError", (event) => {
    if (heal()) event.preventDefault();
  });
})();
// My apps stands in its reader's colours from the first picture on. Colours only, kept by web/apps/home/apps.tsx.
(() => {
  const root = document.documentElement;
  if (root.dataset.app !== "launcher") return;
  try {
    const kept = JSON.parse(localStorage.getItem("sharpen-cloth"));
    if (kept?.theme !== root.dataset.theme) return;
    for (const name of ["cloth", "yoke", "pipe", "plate-ink"])
      if (/^#[\da-f]{3,6}$/i.test(kept[name]))
        root.style.setProperty(`--kept-${name}`, kept[name]);
  } catch {
    // Nothing kept: the cloth is nobody's until the page knows.
  }
})();
// Which of two the bar's third place showed here last, so that the first picture can say it again.
// Kept by web/shell/shell.tsx.
(() => {
  const root = document.documentElement;
  if (root.dataset.app !== "player" && root.dataset.app !== "gameday") return;
  try {
    const kept = localStorage.getItem("sharpen-training");
    if (kept === "training" || kept === "plus") root.dataset.training = kept;
  } catch {
    // Nothing kept: the place waits until the page knows.
  }
})();
// A window of an iPad that is not the whole screen has the system's three dots at its corner, and
// nothing tells the page of them. The narrowest iPad is 744; its own `screen` never turns.
(() => {
  const app = /\bSharpenNative\/\S+ iOS\b/.test(
    globalThis.navigator?.userAgent,
  );
  const { width, height } = globalThis.screen ?? {};
  if (!app || !(Math.min(width, height) >= 744)) return;
  const look = () =>
    document.documentElement.toggleAttribute(
      "data-window-dots",
      innerWidth !== width && innerWidth !== height,
    );
  look();
  addEventListener("resize", look);
})();
// A folded phone's app tells the page of the column beside the camera only once the page stands. The
// column it told last for a window of this size is here from the first picture on; the app corrects it.
(() => {
  const root = document.documentElement;
  if (root.dataset.app !== "player" && root.dataset.app !== "gameday") return;
  const names = ["inset-left", "inset-right", "rail-top", "rail-bottom"];
  const key = () => `sharpen-column ${innerWidth}x${innerHeight}`;
  try {
    const [side, ...sizes] = (localStorage.getItem(key()) ?? "").split(" ");
    if (
      (side === "left" || side === "right") &&
      sizes.length === names.length &&
      sizes.every((size) => /^\d+(\.\d+)?px$/.test(size))
    ) {
      for (const [index, name] of names.entries())
        root.style.setProperty(`--sharpen-${name}`, sizes[index]);
      root.dataset.sharpenRail = side;
    }
    new MutationObserver(() => {
      const side = root.dataset.sharpenRail;
      if (!side) {
        localStorage.removeItem(key());
        return;
      }
      const sizes = names.map((name) =>
        root.style.getPropertyValue(`--sharpen-${name}`).trim(),
      );
      localStorage.setItem(key(), [side, ...sizes].join(" "));
    }).observe(root, { attributeFilter: ["data-sharpen-rail"] });
  } catch {
    // Nothing kept: the column comes when the app tells of it.
  }
})();
