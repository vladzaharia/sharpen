// The theme, and the one line that says what happened. Loaded wherever either is on the page.
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const find = (selector) => document.querySelector(selector);
  // ---------- One line that says what happened, also after the page came back ----------
  const toast = find(".me-toast");
  const SAID = "sharpen:said";
  let quiet;
  const say = (text, failed = false) => {
    if (!toast) return;
    toast.toggleAttribute("data-failed", failed);
    clearTimeout(quiet);
    toast.hidden = true;
    toast.lastElementChild.textContent = text;
    requestAnimationFrame(() => {
      toast.hidden = false;
    });
    quiet = setTimeout(() => {
      toast.hidden = true;
    }, 4000);
  };
  addEventListener("sharpen:said", (event) => say(event.detail));

  const change = (draw) => {
    if (calm.matches || !document.startViewTransition) draw();
    else document.startViewTransition(draw);
  };

  // ---------- A theme is worn while it is chosen, and kept with Done ----------
  const picker = find(".auth-panel > #theme-picker");
  const opener = find("#theme-open");
  if (picker && opener) {
    const root = document.documentElement;
    const choices = picker.querySelector("form");
    const checked = choices.querySelector("input:checked");
    // The page as it was drawn, a holiday's edges and all.
    const DRESS = ["theme", "scheme", "worn", "wornScheme", "thDay"];
    const drawn = DRESS.map((name) => root.dataset[name]);
    const linked = () => find("link[data-theme-sheet]");
    const drawnSheet = linked()?.getAttribute("href");
    const put = (name, value) => {
      if (value) root.dataset[name] = value;
      else delete root.dataset[name];
    };
    const link = (href) => {
      const held = linked();
      if (held?.getAttribute("href") === href) return;
      held?.remove();
      if (!href) return;
      const sheet = document.createElement("link");
      sheet.rel = "stylesheet";
      sheet.href = href;
      sheet.dataset.themeSheet = "";
      document.head.appendChild(sheet);
    };
    const wear = ({ value, dataset: { scheme, sheet } }) => {
      root.dataset.theme = value;
      put("scheme", scheme);
      put("worn", sheet && value);
      put("wornScheme", sheet && (scheme === "light" ? "light" : "dark"));
      put("thDay");
      link(sheet);
    };
    opener.removeAttribute("commandfor");
    opener.removeAttribute("aria-haspopup");
    picker.removeAttribute("closedby");
    // The sheet is a step in the panel, not a layer over the page, so the rest is put out of
    // reach while it is open. The line that says what happened is still read out.
    let held = [];
    const hold = () => {
      for (let node = picker; node !== document.body; node = node.parentElement)
        for (const other of node.parentElement.children)
          if (other !== node && other !== toast && !other.inert) {
            other.inert = true;
            held.push(other);
          }
    };
    const release = () => {
      for (const node of held) node.inert = false;
      held = [];
    };
    const leave = () =>
      change(() => {
        release();
        if (checked) checked.checked = true;
        for (const [at, name] of DRESS.entries()) put(name, drawn[at]);
        link(drawnSheet);
        picker.close();
        opener.hidden = false;
        opener.focus({ preventScroll: true });
      });
    opener.addEventListener("click", () =>
      change(() => {
        opener.hidden = true;
        picker.show();
        hold();
      }),
    );
    choices.addEventListener("change", (event) => wear(event.target));
    const cancel = choices.querySelector('[type="button"]');
    cancel.removeAttribute("commandfor");
    cancel.addEventListener("click", leave);
    // A press beside the sheet leaves the focus on the page itself, so Escape is heard there.
    addEventListener("keydown", (event) => {
      if (event.key === "Escape" && picker.open) leave();
    });
    choices.addEventListener("submit", async (event) => {
      event.preventDefault();
      const done = choices.querySelector('[type="submit"]');
      if (done.ariaBusy === "true") return;
      done.ariaBusy = "true";
      const choice = choices.elements.theme.value;
      // The answer is a way back to this page.
      const answer = await fetch(choices.action, {
        method: "POST",
        body: new URLSearchParams({ theme: choice }),
        redirect: "manual",
      }).catch(() => null);
      done.ariaBusy = null;
      if (answer?.type !== "opaqueredirect")
        return say("The theme wasn’t saved. Try again.", true);
      // The server says what is worn now: a holiday may have come or gone.
      try {
        sessionStorage.setItem(SAID, "Theme saved");
      } catch {}
      location.reload();
    });
  }
  try {
    const said = sessionStorage.getItem(SAID);
    sessionStorage.removeItem(SAID);
    if (said) say(said);
  } catch {}
})();
