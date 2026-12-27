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

  // ---------- A theme is worn and kept as it is chosen ----------
  const picker = find(".auth-panel > #theme-picker");
  const opener = find("#theme-open");
  if (picker && opener) {
    const root = document.documentElement;
    const choices = picker.querySelector("form");
    let kept = choices.querySelector("input:checked");
    // The page as it was drawn, a holiday's edges and all.
    const DRESS = ["theme", "scheme", "worn", "wornScheme", "thDay"];
    const linked = () => find("link[data-theme-sheet]");
    const dress = () => [
      DRESS.map((name) => root.dataset[name]),
      linked()?.getAttribute("href"),
    ];
    let drawn = dress();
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
    // Home's sheet closes with a cross in its corner; this one does the same.
    const done = choices.querySelector('[type="submit"]');
    done.className = "me-close";
    done.setAttribute("aria-label", "Close");
    done.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    choices.prepend(done);
    // Each special edition's tile wears its own sheet, asked for only where the sheet of choices opens.
    for (const { dataset } of choices.querySelectorAll("input[data-sheet]")) {
      const sheet = document.createElement("link");
      sheet.rel = "stylesheet";
      sheet.href = dataset.sheet;
      picker.append(sheet);
    }
    const leave = () =>
      change(() => {
        release();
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
    // One save at a time; what was chosen meanwhile is saved after it.
    let saving = false;
    const save = async (choice) => {
      saving = true;
      const worn = dress();
      // The answer is a way back to this page.
      const answer = await fetch(choices.action, {
        method: "POST",
        body: new URLSearchParams({ theme: choice.value }),
        redirect: "manual",
      }).catch(() => null);
      saving = false;
      const now = choices.querySelector("input:checked");
      if (answer?.type === "opaqueredirect") {
        kept = choice;
        drawn = worn;
        if (now !== choice) save(now);
        return;
      }
      if (now !== choice) return save(now);
      kept.checked = true;
      for (const [at, name] of DRESS.entries()) put(name, drawn[0][at]);
      link(drawn[1]);
      say("The theme wasn’t saved. Try again.", true);
    };
    choices.addEventListener("change", (event) => {
      wear(event.target);
      if (!saving) save(event.target);
    });
    choices.querySelector('[type="button"]').remove();
    // A press beside the sheet leaves the focus on the page itself, so Escape is heard there.
    addEventListener("keydown", (event) => {
      if (event.key === "Escape" && picker.open) leave();
    });
    choices.addEventListener("submit", (event) => {
      event.preventDefault();
      leave();
    });
  }
  try {
    const said = sessionStorage.getItem(SAID);
    sessionStorage.removeItem(SAID);
    if (said) say(said);
  } catch {}
})();
