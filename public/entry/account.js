// Somebody's own account page: what turns, asks and answers without a new page. Loaded only there.
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const find = (selector) => document.querySelector(selector);
  const stage = find(".auth-stage");
  const panel = find(".auth-panel");

  // ---------- One line that says what happened, also after the page came back ----------
  const toast = find(".me-toast");
  const SAID = "sharpen:said";
  let quiet;
  const say = (text) => {
    if (!toast) return;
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
  const reopen = (text) => {
    try {
      sessionStorage.setItem(SAID, text);
    } catch {}
    location.reload();
  };
  const parts = panel ? [...panel.querySelectorAll("[data-part]")] : [];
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
    const kept = () => choices.querySelector("[value='" + worn + "']");
    let worn = root.dataset.theme;
    const wear = (choice) => {
      root.dataset.theme = choice.value;
      if (choice.dataset.scheme) root.dataset.scheme = choice.dataset.scheme;
      else delete root.dataset.scheme;
    };
    opener.removeAttribute("commandfor");
    opener.removeAttribute("aria-haspopup");
    picker.removeAttribute("closedby");
    const leave = () =>
      change(() => {
        const back = kept();
        if (back) {
          back.checked = true;
          wear(back);
        }
        picker.close();
        opener.hidden = false;
        opener.focus({ preventScroll: true });
      });
    opener.addEventListener("click", () =>
      change(() => {
        opener.hidden = true;
        picker.show();
      }),
    );
    choices.addEventListener("change", (event) => wear(event.target));
    const cancel = choices.querySelector('[type="button"]');
    cancel.removeAttribute("commandfor");
    cancel.addEventListener("click", leave);
    picker.addEventListener("keydown", (event) => {
      if (event.key === "Escape") leave();
    });
    choices.addEventListener("submit", async (event) => {
      event.preventDefault();
      const done = choices.querySelector('[type="submit"]');
      if (done.ariaBusy === "true") return;
      done.ariaBusy = "true";
      const choice = choices.elements.theme.value;
      // The answer is a way back to this page, which already wears the theme.
      const answer = await fetch(choices.action, {
        method: "POST",
        body: new URLSearchParams({ theme: choice }),
        redirect: "manual",
      }).catch(() => null);
      done.ariaBusy = null;
      if (answer?.type !== "opaqueredirect")
        return say("The theme wasn’t saved. Try again.");
      worn = choice;
      leave();
      say("Theme saved");
    });
  }
  try {
    const said = sessionStorage.getItem(SAID);
    sessionStorage.removeItem(SAID);
    if (said) say(said);
  } catch {}

  // ---------- A code to keep ----------
  for (const button of document.querySelectorAll("[data-copy]"))
    button.addEventListener("click", async () => {
      const input = document.getElementById(button.dataset.copy);
      input.select();
      try {
        await navigator.clipboard.writeText(input.value);
        button.lastChild.textContent = "Copied";
        setTimeout(() => {
          button.lastChild.textContent = "Copy";
        }, 2000);
      } catch {
        // The whole code stands selected: the person can copy it by hand.
      }
    });

  // ---------- Deletion ----------
  const sure = find("#sure");
  const ask = sure?.form.querySelector('[type="submit"]');
  const settle = () => {
    ask.disabled = !sure.checked;
  };
  if (sure) {
    sure.addEventListener("change", settle);
    addEventListener("pageshow", settle);
    settle();
  }

  // ---------- Sign-in methods ----------
  const methods = find("#methods");
  if (!methods || !panel) return;
  const send = async (path, body) => {
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": methods.dataset.csrf,
        },
        body: JSON.stringify(body),
      });
      const answer = await response.json();
      return response.ok
        ? { answer }
        : { error: answer.error, status: response.status };
    } catch {
      return { error: "No connection. Try again.", status: 0 };
    }
  };
  /** One request to a button: a second press waits for the first answer. */
  const once = async (button, work) => {
    if (button.ariaBusy === "true") return;
    button.ariaBusy = "true";
    await work();
    button.ariaBusy = null;
  };

  const posters = [...document.querySelectorAll(".auth-poster")];
  const turn = (name, focus) => {
    const draw = () => {
      for (const part of parts) part.hidden = part.dataset.part !== name;
      for (const poster of posters)
        poster.hidden = (poster.dataset.for === "code") !== (name === "code");
      stage.dataset.step = name;
      panel.dataset.step = name;
      scrollTo(0, 0);
      focus?.focus({ preventScroll: true });
    };
    change(draw);
  };

  const form = find("#add-form");
  const email = find("#add-email");
  const code = find("#add-code");
  const wrong = (input, text) => {
    const line = document.getElementById(`${input.id}-error`);
    line.lastElementChild.textContent = text;
    line.hidden = !text;
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  if (form) {
    const saying = form.querySelector(".me-saying");
    let request = "";
    const refused = (text) => {
      saying.lastElementChild.textContent = text;
      saying.hidden = !text;
    };
    const mail = async () => {
      refused("");
      wrong(email, "");
      const { answer, error, status } = await send("/api/account/email", {
        address: email.value.trim(),
      });
      if (answer) {
        request = answer.request;
        find("#add-code-to").textContent = email.value.trim();
        code.value = "";
        code.dispatchEvent(new Event("input"));
        wrong(code, "");
        return true;
      }
      if (status === 400) {
        wrong(email, error);
        email.focus();
      } else refused(error);
      return false;
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      once(
        event.submitter ?? form.querySelector('[type="submit"]'),
        async () => {
          if (await mail()) turn("code", code);
        },
      );
    });
    email.addEventListener("input", () => wrong(email, ""));
    code.addEventListener("input", () => wrong(code, ""));
    code.form.addEventListener("submit", (event) => {
      event.preventDefault();
      once(find('[form="add-code-form"][type="submit"]'), async () => {
        const { answer, error } = await send("/api/account/email/verify", {
          request,
          code: code.value,
        });
        if (answer) return reopen("Email added");
        wrong(code, error);
        code.focus();
        code.select();
      });
    });
    find("[data-again]").addEventListener("click", (event) =>
      once(event.currentTarget, async () => {
        if (await mail()) {
          code.focus();
          say("Code sent");
        } else turn("add", email);
      }),
    );
  }
  for (const button of document.querySelectorAll("[data-turn]"))
    button.addEventListener("click", () => {
      const to = button.dataset.turn;
      turn(to, to === "add" ? email : find('[data-method="email"] button'));
    });

  const dialog = find("#remove-method");
  if (!dialog) return;
  const failed = dialog.querySelector(".me-dialog__failed");
  let leaving;
  for (const button of document.querySelectorAll("[data-remove]"))
    button.addEventListener("click", () => {
      leaving = button.dataset;
      failed.hidden = true;
      dialog.querySelector("h2").textContent = leaving.title;
      dialog.showModal();
    });
  dialog
    .querySelector("[data-keep]")
    .addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-yes]").addEventListener("click", (event) =>
    once(event.currentTarget, async () => {
      const { answer, error } = await send("/api/account/methods/remove", {
        method: leaving.remove,
      });
      if (answer) return reopen(leaving.said);
      failed.textContent = error;
      failed.hidden = false;
    }),
  );
})();
