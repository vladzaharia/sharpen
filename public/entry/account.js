// Somebody's own account page: what turns, asks and answers without a new page. Loaded only there.
// theme.js, loaded beside it, shows the line that says what happened.
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const find = (selector) => document.querySelector(selector);
  const stage = find(".auth-stage");
  const panel = find(".auth-panel");

  // theme.js reads this when the page comes back.
  const reopen = (text) => {
    try {
      sessionStorage.setItem("sharpen:said", text);
    } catch {}
    location.reload();
  };
  const say = (text) =>
    dispatchEvent(new CustomEvent("sharpen:said", { detail: text }));
  const parts = panel ? [...panel.querySelectorAll("[data-part]")] : [];
  const change = (draw) => {
    if (calm.matches || !document.startViewTransition) draw();
    else document.startViewTransition(draw);
  };

  // ---------- A code to keep ----------
  for (const button of document.querySelectorAll("[data-copy]"))
    button.addEventListener("click", async () => {
      const code = document.getElementById(button.dataset.copy);
      getSelection().selectAllChildren(code);
      try {
        await navigator.clipboard.writeText(code.textContent);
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
      const error = navigator.onLine
        ? "No connection. Try again."
        : "No signal.";
      return { error, status: 0 };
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
        wrong(code, "");
        request = answer.request;
        const to = find("#add-code-to");
        // The same address is not written again: it would be read out over "Code sent".
        if (to.textContent !== email.value.trim())
          to.textContent = email.value.trim();
        code.value = "";
        code.dispatchEvent(new Event("input"));
        return null;
      }
      return { error, status };
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      once(
        event.submitter ?? form.querySelector('[type="submit"]'),
        async () => {
          const failed = await mail();
          if (!failed) return turn("code", code);
          if (failed.status === 400) {
            wrong(email, failed.error);
            email.focus();
          } else refused(failed.error);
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
        if (answer) return reopen("Email added.");
        wrong(code, error);
        code.focus();
        code.select();
      });
    });
    find("[data-again]").addEventListener("click", (event) =>
      once(event.currentTarget, async () => {
        const failed = await mail();
        if (!failed) {
          code.focus();
          return say("Code sent");
        }
        // The code already mailed still works, so its field stays.
        wrong(code, failed.error);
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
