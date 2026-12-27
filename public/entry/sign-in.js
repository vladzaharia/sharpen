// The parts of sign-in that move. Every page works without this file.
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

  // With no signal a post would leave for the browser's error page and take what was
  // typed with it. It stays here instead, before any other handler sees it. A page with
  // no line to say so lets the press go, and the browser's own page says it.
  addEventListener(
    "submit",
    (event) => {
      if (
        navigator.onLine ||
        !document.querySelector(".me-toast") ||
        event.target.getAttribute("method") === "dialog"
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dispatchEvent(new CustomEvent("sharpen:said", { detail: "No signal." }));
    },
    true,
  );

  // One press, one request. The button stays a button: it only says that it is busy.
  let going;
  const rest = () => {
    clearTimeout(going?.timer);
    going?.button?.removeAttribute("aria-busy");
    going = undefined;
  };
  const go = (button) => {
    button?.setAttribute("aria-busy", "true");
    // A lost answer must not lock the page.
    going = { button, timer: setTimeout(rest, 8000) };
  };
  addEventListener("submit", (event) => {
    if (going) event.preventDefault();
    else if (!event.defaultPrevented) go(event.submitter);
  });
  addEventListener("click", (event) => {
    const link = event.target.closest?.(".auth-panel a.button");
    if (
      !link ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (going) event.preventDefault();
    else go(link);
  });
  addEventListener("pageshow", rest);

  // On an iPhone, Safari moves a field of a posting form to the middle of the whole window,
  // as if no keyboard covered half of it. Here the field and its button are brought above it.
  // A page the person has enlarged keeps the place they chose.
  const view = window.visualViewport;
  const root = document.documentElement;
  const typing = () => {
    const now = document.activeElement;
    return now?.matches("main :is(input, textarea)") && now.form ? now : null;
  };
  let lifting;
  const lift = () => {
    const now = typing();
    const keys = Math.round(root.clientHeight - view.height);
    if (!now || view.scale > 1.01 || keys < 100) {
      root.style.removeProperty("--keys");
      return;
    }
    root.style.setProperty("--keys", `${keys}px`);
    const field = now.closest(".auth-code") ?? now;
    const last = [...now.form.elements].find((one) => one.type === "submit");
    // Boxes are counted from the window or from what is seen of it, as the browser does.
    const from = view.pageTop - scrollY;
    const box = (one) => one.getBoundingClientRect();
    const head = field === now ? (now.labels?.[0] ?? now) : field;
    const top = box(head).top - from - 12;
    const foot = box(field).bottom - from;
    const end = Math.max(foot, last ? box(last).bottom - from : foot) + 12;
    // A phone on its side keeps one line above its keyboard: there it is the field's own.
    let by = (box(field).top - from + foot - view.height) / 2;
    if (end - top <= view.height)
      by = top < 0 ? top : Math.max(end - view.height, 0);
    if (Math.abs(by) > 1)
      scrollBy({ top: by, behavior: calm.matches ? "instant" : "smooth" });
  };
  // Safari moves the page once more after the keyboard stands, and again at a letter.
  const soon = () => {
    clearTimeout(lifting);
    lifting = setTimeout(lift, 120);
  };
  if (view) {
    view.addEventListener("resize", soon);
    for (const name of ["focusin", "focusout", "input"])
      document.addEventListener(name, soon);
  }

  const field = document.querySelector(".auth-code");
  const input = field?.querySelector("input");
  if (!input) return;
  const submit = document.querySelector(`button[form="${input.form?.id}"]`);
  const slots = [...field.querySelectorAll(".auth-slots > svg")];
  // No two digits are sewn on alike. When the thread gives, each hangs its own way.
  const HANG = [
    [-6, 2],
    [-2, 9],
    [-5, 0],
    [-1, 7],
    [-7, 3],
    [-3, 11],
    [-5, 4],
    [-2, 8],
  ];
  const svg = (name, attributes) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes))
      node.setAttribute(key, value);
    return node;
  };
  const move = (node, frames, options) =>
    calm.matches
      ? undefined
      : node.animate(frames, { easing: EASE, ...options });
  const shown = Array(slots.length).fill("");
  let wrong = false;
  // The last digit sends the code, as the button does, and once for the same eight:
  // a code that was refused waits for another digit or for the button.
  let sent = field.dataset.wrong;
  const send = () => {
    const code = input.value;
    if (going || !submit || code.length < slots.length || code === sent) return;
    sent = code;
    input.form.requestSubmit(submit);
  };

  const sew = (slot, digit, at, delay) => {
    const loose = svg("g", { class: "slot-loose" });
    const face = svg("g", { class: "twill-face" });
    const place = svg("g", {
      transform: `translate(${digit === "1" ? 5 : 0} 0)`,
    });
    for (const part of ["rim", "num", "thread"])
      face.append(
        svg("use", { class: `twill-${part}`, href: `#cut-${digit}` }),
      );
    loose.append(face);
    place.append(loose);
    slot.append(place);
    move(
      face,
      [
        {
          transform: `translate(0, -30px) rotate(${HANG[at][0] * 2}deg) scale(1.5)`,
          opacity: 0,
        },
        { opacity: 1, offset: 0.3 },
        { transform: "none" },
      ],
      { duration: 300, delay, fill: "backwards" },
    );
    move(
      face.lastChild,
      [{ strokeDasharray: "0 100" }, { strokeDasharray: "100 0" }],
      {
        duration: 300,
        delay: delay + 200,
        fill: "backwards",
        easing: "linear",
      },
    );
  };
  const rip = (slot) => {
    const old = slot.querySelector(":scope > g:not([data-off])");
    if (!old) return;
    old.dataset.off = "";
    const fall = move(
      old.querySelector(".slot-loose"),
      [{}, { transform: "translate(0, 46px) rotate(9deg)", opacity: 0 }],
      { duration: 180, easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" },
    );
    if (fall) fall.finished.finally(() => old.remove()).catch(() => {});
    else old.remove();
  };
  const hang = (on) => {
    slots.forEach((slot, at) => {
      const loose = slot.querySelector(
        ":scope > g:not([data-off]) .slot-loose",
      );
      if (!loose) return;
      const [turn, drop] = HANG[at];
      loose.style.rotate = on ? `${turn}deg` : "";
      loose.style.translate = on ? `0 ${drop}px` : "";
    });
  };
  const at = () => {
    const place = Math.min(
      input.selectionStart ?? input.value.length,
      slots.length - 1,
    );
    slots.forEach((slot, index) => {
      slot.classList.toggle("is-at", index === place);
    });
  };
  const draw = () => {
    let delay = 0;
    slots.forEach((slot, index) => {
      const digit = input.value[index] ?? "";
      if (digit === shown[index]) return;
      rip(slot);
      if (digit) {
        sew(slot, digit, index, delay);
        delay += 55;
      }
      slot.classList.toggle("has-digit", !!digit);
      shown[index] = digit;
    });
    if (submit) submit.disabled = input.value.length < slots.length;
    at();
  };
  const right = () => {
    if (!wrong) return;
    wrong = false;
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    hang(false);
  };
  const write = (value) => {
    input.value = value.replace(/[^0-9]/g, "").slice(0, slots.length);
    right();
    draw();
  };

  field.classList.add("has-slots");
  input.addEventListener("input", () => {
    const caret = input.selectionStart;
    const clean = input.value.replace(/[^0-9]/g, "");
    if (clean === input.value) {
      right();
      draw();
    } else {
      write(clean);
      input.setSelectionRange(caret - 1, caret - 1);
      at();
    }
    send();
  });
  // A code copied from the email may have a space in the middle, one more than the field takes.
  input.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") ?? "";
    const digits = text.replace(/[^0-9]/g, "");
    if (!digits) return;
    event.preventDefault();
    const { value, selectionStart: from, selectionEnd: to } = input;
    write(
      digits.length >= slots.length
        ? digits
        : value.slice(0, from) + digits + value.slice(to),
    );
    const end = Math.min(from + digits.length, input.value.length);
    input.setSelectionRange(end, end);
    at();
    send();
  });
  document.addEventListener("selectionchange", at);
  addEventListener("pageshow", draw);

  // A code can be there before this file is: typed on a slow line, or filled in by the phone.
  // A page the browser brings back has its old digits and sends nothing.
  const early =
    !!input.value &&
    performance.getEntriesByType("navigation")[0]?.type === "navigate";
  // The digits that did not work come back hanging, all chosen: the next one typed replaces them.
  if (field.dataset.wrong && !input.value) {
    input.value = field.dataset.wrong;
    wrong = true;
  }
  draw();
  if (wrong) {
    for (const sewn of field.getAnimations({ subtree: true })) sewn.finish();
    hang(true);
    input.select();
    move(
      field.querySelector(".auth-slots"),
      [0, -14, 12, -9, 6, -3, 0].map((x) => ({ translate: `${x}px 0` })),
      { duration: 380, easing: "linear" },
    );
  } else if (input.getAttribute("aria-describedby")) wrong = true;
  if (early) {
    write(input.value);
    send();
  }
})();
