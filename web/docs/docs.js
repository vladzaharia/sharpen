(() => {
  const root = document.documentElement;
  root.dataset.motion = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "off"
    : "on";
  // The mark's bars slide in on the first guide of a visit, not on every page after it.
  try {
    if (sessionStorage.getItem("docs-seen")) root.dataset.back = "";
    else sessionStorage.setItem("docs-seen", "1");
  } catch {}

  const main = () => {
    const all = (selector, from = document) => [
      ...from.querySelectorAll(selector),
    ];
    const io = "IntersectionObserver" in window;
    const motion = root.dataset.motion === "on";

    /* ---------- Guides sheet on phone and tablet ---------- */
    const drawer = document.getElementById("drawer");
    const opener = document.querySelector(".open");
    if (drawer && opener) {
      opener.addEventListener("click", () => {
        drawer.showModal();
        opener.setAttribute("aria-expanded", "true");
      });
      drawer.addEventListener("close", () =>
        opener.setAttribute("aria-expanded", "false"),
      );
      drawer
        .querySelector(".x")
        .addEventListener("click", () => drawer.close());
      // A tap on the dimmed page beside the sheet closes it.
      drawer.addEventListener("click", (event) => {
        if (event.target === drawer) drawer.close();
      });
      for (const a of all("a", drawer))
        a.addEventListener("click", () => drawer.close());
      matchMedia("(min-width: 900px)").addEventListener("change", (event) => {
        if (event.matches && drawer.open) drawer.close();
      });
    }

    /* ---------- The current guide is in view in a long sidebar ---------- */
    const side = document.querySelector(".side");
    const here = side?.querySelector("a.on");
    if (side && here && side.scrollHeight > side.clientHeight) {
      const top =
        here.offsetTop + here.offsetHeight / 2 - side.clientHeight / 2;
      side.scrollTop = Math.max(0, top);
    }

    /* ---------- Screenshots open full size ---------- */
    const box = document.getElementById("lb");
    if (box?.showModal) {
      const big = box.querySelector("img");
      for (const link of all(".zoom")) {
        link.addEventListener("click", (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          const img = link.querySelector("img");
          big.src = link.href;
          big.alt = img.alt;
          big.width = img.width;
          big.height = img.height;
          box.classList.toggle("phone", !!link.closest(".phone"));
          box.showModal();
        });
      }
      box.querySelector(".x").addEventListener("click", () => box.close());
      // A tap anywhere closes it: the backdrop, the margin or the image.
      box.addEventListener("click", (event) => {
        if (!event.target.closest(".x")) box.close();
      });
    }

    /* ---------- Copy buttons ---------- */
    for (const button of all(".cp")) {
      const label = button.getAttribute("aria-label");
      let timer = 0;
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(
            button.previousElementSibling.textContent,
          );
        } catch {
          return;
        }
        button.classList.add("ok");
        button.setAttribute("aria-label", "Copied");
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove("ok");
          button.setAttribute("aria-label", label);
        }, 1600);
      });
    }

    /* ---------- Drawn Discord answers work, as on the home page ---------- */
    for (const figure of all("[data-answers]")) {
      const box = figure.querySelector(".states");
      const buttons = all("[data-answer]", figure);
      for (const button of buttons) {
        button.setAttribute("aria-pressed", "false");
        button.addEventListener("click", () => {
          if (button.classList.contains("busy")) return;
          const run = () => {
            for (const other of buttons)
              other.setAttribute("aria-pressed", String(other === button));
            for (const card of box.children)
              card.classList.toggle(
                "on",
                card.dataset.state === button.dataset.answer,
              );
          };
          if (!motion) return run();
          button.classList.add("busy");
          setTimeout(() => {
            button.classList.remove("busy");
            run();
          }, 450);
        });
      }
    }

    /* ---------- On this page: the section being read ---------- */
    const links = all(".toc a");
    if (links.length) {
      const native = CSS.supports("scroll-target-group: auto");
      const current = (a) => {
        if (!native) return a.classList.contains("target-current");
        try {
          return a.matches(":target-current");
        } catch {
          return false;
        }
      };
      const mirror = () => {
        for (const a of links) {
          if (current(a)) a.setAttribute("aria-current", "true");
          else a.removeAttribute("aria-current");
        }
      };
      if (native) {
        addEventListener("scrollend", mirror);
        mirror();
      } else if (io) {
        const heads = links.map((a) =>
          document.getElementById(a.hash.slice(1)),
        );
        const pick = () => {
          const line = innerHeight / 2;
          let at = -1;
          heads.forEach((h, i) => {
            if (h.getBoundingClientRect().top < line) at = i;
          });
          links.forEach((a, i) => {
            a.classList.toggle("target-current", i === at);
          });
          mirror();
        };
        const spy = new IntersectionObserver(pick, {
          rootMargin: "-50% 0px -50% 0px",
        });
        for (const h of heads) spy.observe(h);
        addEventListener("scrollend", pick);
        pick();
      }
    }

    /* ---------- Motion ---------- */
    // Without motion every drawing shows its end state.
    if (!motion || !io) {
      for (const el of all("[data-once]")) el.classList.add("done");
      for (const li of all(".steps li")) li.classList.add("on");
      return;
    }

    const seen = (el, threshold, run) => {
      const watch = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          watch.disconnect();
          run();
        },
        { threshold },
      );
      watch.observe(el);
    };

    // Steps: a puck is passed along the list and each number lights as it arrives.
    for (const track of all(".track")) {
      const puck = track.querySelector(".puck");
      const items = all(".steps li", track);
      let at = 0;
      const place = () => {
        const base = track.getBoundingClientRect();
        const num = items[at].querySelector(".num").getBoundingClientRect();
        puck.style.transform = `translate(${num.left - base.left}px, ${num.top - base.top - 33}px)`;
      };
      puck.classList.add("parked");
      new ResizeObserver(() => {
        puck.classList.add("parked");
        place();
      }).observe(track);
      seen(track, 0.4, () => {
        items[0].classList.add("on");
        const pass = () => {
          if (at === items.length - 1) return;
          const reached = items[++at];
          puck.classList.remove("parked");
          // The puck is out of sight while it crosses the numeral above and lands clear of the next.
          puck.classList.add("hop");
          place();
          setTimeout(() => puck.classList.remove("hop"), 240);
          setTimeout(() => reached.classList.add("on"), 300);
          setTimeout(pass, 560);
        };
        setTimeout(pass, 520);
      });
    }

    for (const el of all("[data-once]"))
      seen(el, 0.35, () => el.classList.add("done"));
    // Reveals hide their content only once this script has run to the end.
    root.classList.add("ready");
  };

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", main);
  else main();
})();
