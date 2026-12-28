(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const motion = () => {
    root.dataset.motion = reduced.matches ? "off" : "on";
  };
  motion();
  reduced.addEventListener("change", motion);

  // A guide opened or left out of sight has its cut skipped. Nobody waits for that
  // answer, and the browser would report it as a failure of the page.
  for (const type of ["pageswap", "pagereveal"])
    addEventListener(type, ({ activation, viewTransition }) => {
      viewTransition?.ready.catch(() => {});
      // An app beside the guides has no cut of its own and would report ours as its failure.
      const to = activation?.entry?.url;
      if (
        to &&
        /^\/(apps|dashboard|profiles?|signin|teams)(\/|$)/.test(
          new URL(to).pathname,
        )
      )
        viewTransition?.skipTransition();
    });

  const $ = (selector, within = document) => within.querySelector(selector);
  const $$ = (selector, within = document) => [
    ...within.querySelectorAll(selector),
  ];

  // Every guide is already a link in the list. A search shows the same links flat,
  // each with its group and the heading that answers. A result can also be a rink
  // or an API, a link into its guide.
  function searching() {
    const form = $(".seek38");
    const lists = $("[data-guides]");
    if (!form || !lists) return;
    const input = $("input", form);
    const status = $('[role="status"]', form);
    const hits = $(".hits");
    const none = $(".nohits");
    const seen = new Set();
    // Parts of the code answer its own readers; anyone else types a part's name whole.
    const inside = location.pathname.includes("/development");
    const guides = $$("a[href]", lists)
      .filter((link) => {
        const group = link.closest("[data-group]");
        if (!group || seen.has(link.pathname)) return false;
        seen.add(link.pathname);
        return true;
      })
      .map((link) => {
        const group = link.closest("[data-group]").dataset.group;
        return {
          href: link.href,
          title: link.textContent,
          group,
          name: normalize(link.textContent),
          words: (link.dataset.words ?? "").split(",").map(normalize),
          text: normalize(
            `${group} ${link.textContent}, ${link.dataset.aliases ?? ""}, ${link.dataset.words ?? ""}`,
          ),
          members: (link.dataset.members ?? "")
            .split(" ")
            .filter(Boolean)
            .map((entry) => {
              const [name, alternatives = ""] = entry.split(":");
              return { name, term: normalize(name), alternatives };
            }),
        };
      });
    const members = guides.flatMap((guide) =>
      guide.members.map((member) => ({ ...member, guide })),
    );
    const find = (query) => {
      const packed = query.replaceAll(" ", "");
      const exact = members.filter(({ term }) => term === packed);
      const apis = (
        exact.length
          ? exact
          : packed.length < 3 || !inside
            ? []
            : members.filter(
                ({ term, alternatives }) =>
                  term.includes(packed) || alternatives.includes(packed),
              )
      ).map(({ name, guide }) => ({
        href: `${guide.href}#${name}`,
        title: name,
        of: guide.title,
      }));
      // An API's own name finds only the API, unless it is also an everyday word.
      if (exact.length && !guides.some(({ words }) => words.includes(query)))
        return apis;
      return [
        ...ranked(guides, query).map((guide) => {
          const part = partAt(guide, query);
          return {
            href: guide.href + (part?.at ?? ""),
            title: guide.title,
            heading: part?.title,
            of: guide.group,
          };
        }),
        ...apis,
      ];
    };
    let applied = "";
    const wipe = $(".find38__x", form);
    const filter = () => {
      wipe.hidden = !input.value;
      const query = normalize(input.value);
      if (query === applied) return;
      applied = query;
      const found = query ? find(query) : [];
      hits.replaceChildren(
        ...found.map(({ href, title, heading, of }) => {
          const item = document.createElement("li");
          const link = document.createElement("a");
          const what = document.createElement("span");
          const name = document.createElement("b");
          const group = document.createElement("span");
          link.href = href;
          what.className = "hit";
          group.className = "hit__of";
          name.textContent = title;
          group.textContent = of;
          what.append(name);
          if (heading) {
            const part = document.createElement("span");
            part.className = "hit__at";
            part.textContent = heading;
            what.append(" ", part);
          }
          link.append(what, " ", group);
          item.append(link);
          return item;
        }),
      );
      lists.hidden = Boolean(query);
      form.closest(".top38")?.toggleAttribute("data-asked", Boolean(query));
      hits.hidden = !found.length;
      none.hidden = !query || found.length > 0;
      const room = hits.closest(".hits38");
      if (room) room.hidden = !query;
      status.textContent = query
        ? `${found.length} ${found.length === 1 ? "guide" : "guides"}`
        : "";
      const scroller = form.closest(".over38__body, .rail38");
      if (scroller) scroller.scrollTop = 0;
    };
    // The headings come with the first search. Without them the titles still answer.
    const source = $('link[rel="alternate"][type="application/json"]');
    let asked = false;
    const headings = () => {
      if (asked) return;
      asked = true;
      fetch(source.href)
        .then((response) => (response.ok ? response.json() : []))
        .then((all) => {
          for (const { href, title, words, parts } of all) {
            const url = new URL(href, location).href;
            const named = parts.map(([name, at, other]) => ({
              title: name,
              at,
              name: normalize(name),
              words: other.split(",").map(normalize).filter(Boolean),
            }));
            const guide = guides.find((one) => one.href === url);
            if (guide) guide.parts = named;
            else if (title)
              guides.push({
                href: url,
                title,
                group: RINKS,
                name: normalize(title),
                words: [],
                text: normalize(`${title}, ${words}`),
                parts: named,
              });
          }
          applied = "";
          filter();
        })
        .catch(() => {
          asked = false;
        });
    };
    input.addEventListener("focus", headings);
    input.addEventListener("input", headings);
    const clear = () => {
      input.value = "";
      filter();
      input.focus();
    };
    input.addEventListener("input", filter);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value) {
        event.preventDefault();
        clear();
      } else if (event.key === "Enter" && !event.isComposing) {
        const first = $("a", hits);
        if (!hits.hidden && first) first.click();
      }
    });
    for (const button of [wipe, $("button", none)])
      button.addEventListener("click", clear);
    // Back and Forward can restore the field after the page is ready, without an input event.
    addEventListener("pageshow", () => {
      filter();
      if (input.value) headings();
    });
    filter();
  }

  // The lists stand beside the guide where they fit. On a phone and a tablet the
  // same lists move into a sheet and back again.
  function sheets() {
    const template = $("#over-sheet");
    if (!template) return;
    const wide = matchMedia("(min-width: 1100px)");
    for (const link of $$(".foot-bar a")) {
      const nav = $(link.hash);
      const inside = $(".rail38__in, .here__in", nav);
      const button = document.createElement("button");
      button.type = "button";
      button.append(...link.childNodes);
      button.setAttribute("aria-haspopup", "dialog");
      link.replaceWith(button);
      const sheet = template.content.firstElementChild.cloneNode(true);
      const left = link.dataset.sheet === "left";
      const title = $("h2", sheet);
      title.textContent = left ? "Guides" : "On this page";
      title.id = `${nav.id}-title`;
      sheet.setAttribute("aria-labelledby", title.id);
      sheet.classList.add(left ? "over38--left" : "over38--foot");
      document.body.append(sheet);
      let leaving;
      let jumped;
      const close = (now) => {
        if (!sheet.open || leaving) return;
        sheet.classList.add("is-going");
        leaving = setTimeout(
          () => sheet.close(),
          now || reduced.matches ? 0 : 160,
        );
      };
      sheet.addEventListener("close", () => {
        clearTimeout(leaving);
        leaving = undefined;
        sheet.classList.remove("is-going");
        root.classList.remove("has-shut");
        nav.append(inside);
        // The dialog gives focus back to its button; a jump moves on to its heading.
        if (jumped) {
          jumped.tabIndex = -1;
          jumped.focus({ preventScroll: true });
          jumped = undefined;
        }
      });
      sheet.addEventListener("cancel", (event) => {
        if (event.target !== sheet) return;
        event.preventDefault();
        close();
      });
      sheet.addEventListener("click", (event) => {
        if (
          event.target === sheet ||
          event.target.closest(".over38__head button")
        )
          close();
        else if (
          event.target.closest("a") &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey
        ) {
          const jump = event.target.closest(".toc a");
          jumped = jump && document.getElementById(jump.hash.slice(1));
          close(true);
        }
      });
      button.addEventListener("click", () => {
        $(".over38__body", sheet).append(inside);
        root.classList.add("has-shut");
        sheet.showModal();
        title.focus();
        $("[aria-current]", inside)?.scrollIntoView({ block: "center" });
      });
      wide.addEventListener("change", () => close(true));
    }
    const here = $(".rail38 [aria-current]");
    const rail = $(".rail38");
    if (here && wide.matches) {
      // The list starts below the title, so only its upper part is in view.
      const seen = Math.min(
        rail.clientHeight,
        innerHeight - rail.getBoundingClientRect().top,
      );
      // A short way is no way: it would only push the first heading under the search box.
      const way = here.offsetTop - Math.max(seen / 2, 140);
      rail.scrollTop = way < 64 ? 0 : way;
      // The last guides cannot scroll that far up: give the list room below,
      // with a line to spare for the step back at the end.
      const under = here.getBoundingClientRect().bottom + 48 - innerHeight;
      if (under > 0) {
        $(".rail38__in", rail).style.paddingBottom = `${under}px`;
        rail.scrollTop += under;
      }
      // No line stands half under the search box: go back to its top edge.
      const edge = $(".seek38", rail).getBoundingClientRect().bottom + 8;
      const cut = $$(".tree :is(h2, a)", rail)
        .map((line) => line.getBoundingClientRect())
        .find((line) => line.bottom > edge);
      if (cut && cut.top < edge) rail.scrollTop -= edge - cut.top;
    }
  }

  function contents() {
    const links = $$(".toc a");
    if (!links.length) return;
    const heads = links.map((a) => document.getElementById(a.hash.slice(1)));
    const header = $(".h-bar");
    const label = $(".foot-bar > :last-child span");
    let current = -1;
    const sync = () => {
      const top = Math.max(0, header.getBoundingClientRect().bottom);
      const line = top + (innerHeight - top) * 0.3;
      const offsets = heads.map((h) =>
        h.getClientRects().length ? h.getBoundingClientRect().top : Infinity,
      );
      const end = scrollY + innerHeight >= root.scrollHeight - 1;
      const target = document.querySelector("main :target");
      const rect = target?.getBoundingClientRect();
      let at = offsets.findLastIndex((offset) => offset <= line);
      // A bookmark can point to a step or an API inside a section. Several
      // sections can also share the same scroll position near the footer.
      if (
        rect?.height &&
        rect.top >= top - 1 &&
        rect.top < innerHeight &&
        (end || rect.top <= line || target === document.activeElement)
      )
        at = heads.findLastIndex(
          (head) =>
            head === target ||
            head.compareDocumentPosition(target) &
              Node.DOCUMENT_POSITION_FOLLOWING,
        );
      else if (end && scrollY > 0) at = offsets.findLastIndex(Number.isFinite);
      if (current === at) return;
      links[current]?.removeAttribute("aria-current");
      links[at]?.setAttribute("aria-current", "true");
      current = at;
      if (label) label.textContent = links[at]?.textContent ?? "On this page";
    };
    addEventListener("scroll", sync, { passive: true });
    addEventListener("resize", sync);
    addEventListener("hashchange", sync);
    // Some browsers resolve :target after DOMContentLoaded. A short article
    // already fits the screen, so opening its bookmark fires no scroll event.
    addEventListener("pageshow", sync);
    const directory = document.querySelector(".kit-directory");
    if (directory) new ResizeObserver(sync).observe(directory);
    // Expanding source can move later sections without scrolling the document.
    document.addEventListener("toggle", sync, true);
    sync();
  }

  // Firefox can stop scrolling as soon as part of a control is visible.
  // Let native Tab navigation finish before revealing a clipped target.
  function revealTabFocus() {
    const header = $(".h-bar");
    let pending;
    const cancel = () => cancelAnimationFrame(pending);
    addEventListener("pointerdown", cancel, true);
    addEventListener("keydown", (event) => {
      cancel();
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const previous = document.activeElement;
      pending = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (
          event.defaultPrevented ||
          active === previous ||
          !active?.matches(":focus-visible")
        )
          return;
        const rail = active.closest(".rail38, .here, .over38");
        if (!rail && !active.closest("main, .h-foot")) return;
        const target = rail || active.closest("label, .ui-binary") || active;
        const { top, bottom, height } = target.getBoundingClientRect();
        const style = getComputedStyle(target);
        // A rail draws its rings inside itself: a 2px ring, 2px away.
        const ring = Math.max(
          rail ? 4 : 0,
          Number.parseFloat(style.outlineWidth) +
            Number.parseFloat(style.outlineOffset),
        );
        const edge =
          getComputedStyle(header).position === "sticky"
            ? Math.max(0, header.getBoundingClientRect().bottom)
            : 0;
        if (top >= edge + ring && bottom <= innerHeight - ring) return;
        // At the footer the grid stops the sticky rail, leaving its top
        // behind the header. Reveal only the portion the header covers.
        if (rail && top < edge + ring) {
          scrollBy({ top: Math.floor(top - edge - ring), behavior: "instant" });
          return;
        }
        // Keep the reader's place on a picture taller than the reading area.
        const room = innerHeight - edge;
        const visible = Math.min(innerHeight, bottom) - Math.max(edge, top);
        const fits = height + 2 * ring <= room;
        if (!fits && visible >= room * 0.75) return;
        // A picture can fit on screen but exceed the scroll padding's bounds.
        // In that case nearest can leave one edge clipped. Move only that edge.
        if (fits && target.matches(".zoom")) {
          const { scrollPaddingTop, scrollPaddingBottom } =
            getComputedStyle(root);
          const padding =
            Number.parseFloat(scrollPaddingTop) +
            Number.parseFloat(scrollPaddingBottom);
          if (height > innerHeight - padding) {
            const offset = top - edge - ring;
            scrollBy({
              top:
                offset < 0
                  ? Math.floor(offset)
                  : Math.ceil(bottom + ring - innerHeight),
              behavior: "instant",
            });
            return;
          }
        }
        target.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: "instant",
        });
      });
    });
  }

  // Keep wide tables keyboard-scrollable. A stacked table needs no extra focus stop.
  function tables() {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const wrapper = target.parentElement;
        if (wrapper.scrollWidth > wrapper.clientWidth) wrapper.tabIndex = 0;
        else wrapper.removeAttribute("tabindex");
      }
    });
    for (const table of document.querySelectorAll(".tbl table"))
      observer.observe(table);
  }

  function viewer() {
    const box = $("#view");
    if (!box?.showModal) return;
    const room = $(".h-view__room", box);
    const big = $("img", box);
    const zoom = $("[data-zoom]", box);
    const enlarge = (on) => {
      zoom.setAttribute("aria-pressed", on);
      box.toggleAttribute("data-zoomed", on);
      room.scrollTo(0, 0);
    };
    const turn = () => enlarge(!box.hasAttribute("data-zoomed"));
    zoom.addEventListener("click", turn);
    big.addEventListener("click", turn);
    $("[data-close]", box).addEventListener("click", () => box.close());
    room.addEventListener("click", (event) => {
      if (event.target === room) box.close();
    });
    for (const link of $$(".shot .zoom"))
      link.addEventListener("click", (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        const img = $("img", link);
        // A narrow window shows the phone picture, so that one opens.
        const phone = img.currentSrc.endsWith("-phone.webp");
        big.src = phone ? img.currentSrc : link.href;
        big.alt = img.alt;
        // A phone's screen shows at the size that it has in the hand.
        box.classList.toggle(
          "is-phone",
          phone || Boolean(link.closest(".phone")),
        );
        big.width = img.naturalWidth || img.width;
        big.height = img.naturalHeight || img.height;
        big.style.setProperty("--ratio", big.width / big.height);
        enlarge(false);
        box.showModal();
      });
  }

  async function take(code) {
    try {
      await navigator.clipboard.writeText(code.textContent);
      return true;
    } catch {
      getSelection().selectAllChildren(code);
      return false;
    }
  }
  function copy() {
    for (const button of $$(".prose .cp, .code38__copy")) {
      const small = button.matches(".cp");
      const code = $("code", button.parentElement);
      const words = small ? button.getAttribute("aria-label") : "Copy";
      const tell = (text) => {
        if (small) button.setAttribute("aria-label", text);
        else button.textContent = text;
      };
      let timer;
      button.addEventListener("click", async () => {
        const done = await take(code);
        button.classList.toggle("ok", done);
        tell(done ? "Copied" : "Code selected. Copy it yourself.");
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove("ok");
          tell(words);
        }, 1600);
      });
    }
  }

  // Safari draws a lost picture as a small mark without its words, so the words take its place.
  function pictures() {
    const lost = (img) => {
      if (!img.matches?.(".shot .zoom img") || img.hidden) return;
      const words = document.createElement("span");
      words.className = "shot__alt";
      words.textContent = img.alt;
      img.hidden = true;
      img.closest(".zoom").append(words);
    };
    document.addEventListener("error", (event) => lost(event.target), true);
    for (const img of $$(".shot .zoom img"))
      if (img.complete && !img.naturalWidth) lost(img);
  }

  function examples() {
    for (const figure of document.querySelectorAll(".dc[data-answers]")) {
      const box = figure.querySelector(".states");
      const buttons = figure.querySelectorAll("[data-answer]");
      for (const button of buttons) {
        button.disabled = false;
        button.ariaPressed = false;
        button.addEventListener("click", () => {
          for (const other of buttons) other.ariaPressed = other === button;
          for (const card of box.children)
            card.classList.toggle(
              "on",
              card.dataset.state === button.dataset.answer,
            );
        });
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    root.dataset.live = "";
    pictures();
    contents();
    searching();
    sheets();
    revealTabFocus();
    tables();
    viewer();
    copy();
    examples();
    // Only the docs' own host serves this worker; anywhere else it is refused.
    navigator.serviceWorker?.register("/sw-docs.js").catch(() => {});
  });
})();
