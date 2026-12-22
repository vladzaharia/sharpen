(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const motion = () => {
    root.dataset.motion = reduced.matches ? "off" : "on";
  };
  motion();
  reduced.addEventListener("change", motion);

  function navigation() {
    const side = document.getElementById("drawer");
    const search = side.querySelector("input");
    const status = side.querySelector('[role="status"]');
    const empty = side.querySelector(".no-guides");
    const groups = [...side.querySelectorAll("[data-name]")];
    for (const button of side.querySelectorAll("h2 button")) {
      button.addEventListener("click", () =>
        button.setAttribute(
          "aria-expanded",
          button.getAttribute("aria-expanded") !== "true",
        ),
      );
    }
    const normalize = (value) =>
      value
        .toLowerCase()
        .replace(/[’']/g, "")
        .replace(/[\s\p{Dash_Punctuation}]+/gu, " ")
        .trim();
    // A result is a real link to the documented API. Start with the rendered
    // page URL so single-host previews and the public Guide behave alike.
    const members = [...side.querySelectorAll("li[data-members]")].flatMap(
      (item) =>
        item.dataset.members.split(" ").map((entry) => {
          const [name, alternatives = ""] = entry.split(":");
          return { item, name, term: normalize(name), alternatives };
        }),
    );
    let appliedQuery = "";
    const filter = () => {
      const query = normalize(search.value);
      if (query === appliedQuery) return;
      appliedQuery = query;
      for (const result of side.querySelectorAll("[data-result]"))
        result.remove();
      const compact = query.replaceAll(" ", "");
      const exact = members.some(({ term }) => term === compact);
      for (const { item, name, term, alternatives } of members) {
        if (
          exact
            ? term !== compact
            : compact.length < 3 ||
              !(term.includes(compact) || alternatives.includes(compact))
        )
          continue;
        const result = document.createElement("li");
        result.dataset.result = "";
        const link = document.createElement("a");
        link.href = item.querySelector("a").href;
        link.hash = name;
        link.textContent = name;
        result.append(link);
        item.parentNode.append(result);
      }
      let found = 0;
      for (const group of groups) {
        const matches = (link) =>
          link.hasAttribute("data-result") ||
          (!exact &&
            normalize(
              `${group.dataset.name} ${link.textContent}, ${link.dataset.aliases ?? ""}`,
            ).includes(query));
        const button = group.querySelector("button");
        if (!button) {
          group.hidden = !matches(group);
          if (!group.hidden) found++;
          continue;
        }
        const items = [...group.querySelectorAll("li")];
        for (const item of items) {
          item.hidden = !matches(item);
          if (!item.hidden) found++;
        }
        group.hidden = items.every((item) => item.hidden);
        if (query) {
          button.dataset.expanded ??= button.getAttribute("aria-expanded");
          button.setAttribute("aria-expanded", "true");
        } else if (button.dataset.expanded) {
          button.setAttribute("aria-expanded", button.dataset.expanded);
          delete button.dataset.expanded;
        }
      }
      empty.hidden = found !== 0;
      status.textContent = query
        ? `${found} ${found === 1 ? "guide" : "guides"}`
        : "";
      side.scrollTop = 0;
    };
    search.addEventListener("input", filter);
    empty.querySelector("button").addEventListener("click", () => {
      search.value = "";
      filter();
      search.focus();
    });
    root.dataset.guides = "";
    filter();
    // Back and Forward can restore the field after DOMContentLoaded without an input event.
    addEventListener("pageshow", filter);

    if (!("popover" in HTMLElement.prototype)) return;
    root.dataset.popovers = "";
    // The same links stay inline at larger sizes. Only compact menus enter the top layer.
    for (const trigger of document.querySelectorAll(
      ".top button.open, .guide-heading button.jump",
    )) {
      const menu = document.getElementById(
        trigger.getAttribute("popovertarget"),
      );
      if (!menu.showPopover) continue;
      const isOpen = () => menu.matches(":popover-open");
      const showCurrent = () => {
        const current = menu.querySelector("[aria-current]");
        if (!current || !menu.clientHeight) return;
        const focused = current.getBoundingClientRect();
        const view = menu.getBoundingClientRect();
        if (focused.top < view.top || focused.bottom > view.bottom)
          menu.scrollTop +=
            focused.top - view.top - (view.height - focused.height) / 2;
      };
      const layout = () => {
        if (trigger.getClientRects().length)
          menu.setAttribute("popover", "auto");
        else {
          menu.removeAttribute("popover");
          showCurrent();
        }
      };
      layout();
      new ResizeObserver(layout).observe(trigger);
      menu.addEventListener("toggle", () => {
        trigger.setAttribute("aria-expanded", isOpen());
        if (isOpen()) showCurrent();
      });
      menu.addEventListener("click", (e) => {
        if (
          e.target.closest("a") &&
          isOpen() &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey
        )
          menu.hidePopover();
      });
      menu.addEventListener("focusout", (e) => {
        if (
          e.relatedTarget &&
          !menu.contains(e.relatedTarget) &&
          e.relatedTarget !== trigger &&
          isOpen()
        )
          menu.hidePopover();
      });
    }
  }

  function contents() {
    const links = [...document.querySelectorAll(".toc li a")];
    if (!links.length) return;
    const heads = links.map((a) => document.getElementById(a.hash.slice(1)));
    const header = document.querySelector(".top");
    let current = -1;
    const sync = () => {
      const top = Math.max(0, header.getBoundingClientRect().bottom);
      const line = top + (innerHeight - top) / 4;
      const offsets = heads.map((h) =>
        h.getClientRects().length ? h.getBoundingClientRect().top : Infinity,
      );
      const end = scrollY + innerHeight >= root.scrollHeight - 1;
      const target = document.querySelector(".guide-main :target");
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
    const header = document.querySelector(".top");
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
        const rail = active.closest(":is(.side,.toc):not([popover],:target)");
        if (!rail && !active.closest(".guide-main, .foot")) return;
        const target = rail || active.closest("label, .ui-binary") || active;
        const { top, bottom, height } = target.getBoundingClientRect();
        const style = getComputedStyle(target);
        const ring = Math.max(
          0,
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
    const box = document.getElementById("lb");
    if (!box?.showModal) return;
    const big = box.querySelector("img");
    const view = big.parentElement;
    const zoom = box.querySelector(".magnify");
    const magnify = (enlarged) => {
      zoom.setAttribute("aria-pressed", enlarged);
      view.tabIndex = enlarged ? 0 : -1;
      view.scrollTo(0, 0);
    };
    zoom.addEventListener("click", () =>
      magnify(zoom.getAttribute("aria-pressed") !== "true"),
    );
    for (const link of document.querySelectorAll(".shot .zoom")) {
      link.addEventListener("click", (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        const img = link.querySelector("img");
        big.src = link.href;
        big.alt = img.alt;
        big.width = img.naturalWidth || img.width;
        big.height = img.naturalHeight || img.height;
        magnify(false);
        box.showModal();
      });
    }
    box.addEventListener("click", (event) => {
      if (event.target === box || event.target === view) box.close();
    });
  }

  function copy() {
    for (const button of document.querySelectorAll(".prose .cp")) {
      const label = button.getAttribute("aria-label");
      let timer;
      button.addEventListener("click", async () => {
        const code = button.previousElementSibling;
        try {
          await navigator.clipboard.writeText(code.textContent);
          button.classList.add("ok");
          button.setAttribute("aria-label", "Copied");
        } catch {
          const range = new Range();
          range.selectNodeContents(code);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          button.setAttribute("aria-label", "Copy failed. Text selected.");
        }
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.classList.remove("ok");
          button.setAttribute("aria-label", label);
        }, 1600);
      });
    }
  }

  function examples() {
    for (const figure of document.querySelectorAll(".dc[data-answers]")) {
      const box = figure.querySelector(".states");
      const buttons = figure.querySelectorAll("[data-answer]");
      for (const button of buttons) {
        button.disabled = false;
        button.setAttribute("aria-pressed", "false");
        button.addEventListener("click", () => {
          for (const other of buttons)
            other.setAttribute("aria-pressed", other === button);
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
    contents();
    navigation();
    revealTabFocus();
    tables();
    viewer();
    copy();
    examples();
  });

  // Only the docs' own host serves this worker; anywhere else there is nothing to register.
  if (
    "serviceWorker" in navigator &&
    location.hostname.startsWith("docs.") &&
    window.top === window &&
    !new URLSearchParams(location.search).has("frame_id")
  )
    addEventListener("load", () =>
      navigator.serviceWorker.register("/sw-docs.js").catch(() => {}),
    );
})();
