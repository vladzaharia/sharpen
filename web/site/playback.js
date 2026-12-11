(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const compact = matchMedia("(max-width: 700px)");
  const panels = [...document.querySelectorAll("[data-panel]")];
  const scenes = [...document.querySelectorAll("figure.scene")];
  const picker = document.querySelector("[data-picker]");
  const prev = document.querySelector("[data-prev]");
  const next = document.querySelector("[data-next]");
  const replay = document.querySelector("[data-replay]");
  const versions = [...document.querySelectorAll("[data-version]")];
  const chapters = [...document.querySelectorAll("[data-chapter]")];
  const announcement = document.querySelector("[data-announcement]");
  let selected = 0;
  let observer;

  // Force a single first frame for both sets of moving parts before starting the timelines.
  function play(group) {
    for (const el of group) {
      el.classList.remove("run", "primed");
      el.classList.add("done");
    }
    if (reduced.matches || !group.length) return;
    group[0].getBoundingClientRect();
    for (const el of group) el.classList.add("run");
  }

  function playPair() {
    play([...panels[selected].querySelectorAll(".scene")]);
  }

  function select(index, push = false) {
    selected = index;
    const panel = panels[index];
    const key = panel.dataset.panel;
    for (const item of panels) item.hidden = item !== panel;
    picker.value = key;
    prev.disabled = index === 0;
    next.disabled = index === panels.length - 1;
    replay.disabled = reduced.matches;
    const count = `${index + 1} of ${panels.length}`;
    document.querySelector("[data-count]").textContent = count;
    for (const link of chapters) {
      if (link.dataset.chapter === key)
        link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    }
    if (push && location.hash !== `#${key}`)
      history.pushState(null, "", `#${key}`);
    if (announcement)
      announcement.textContent = `${picker.selectedOptions[0].textContent}, ${count}`;
    playPair();
  }

  function fromHash() {
    const found = panels.findIndex((el) => el.id === location.hash.slice(1));
    select(Math.max(found, 0));
  }

  function setupHomepage() {
    observer?.disconnect();
    for (const el of scenes) el.classList.remove("run", "primed");
    if (reduced.matches || !("IntersectionObserver" in window)) {
      for (const el of scenes) el.classList.add("done");
      return;
    }
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.18) continue;
          observer.unobserve(entry.target);
          play([entry.target]);
        }
      },
      { threshold: 0.18 },
    );
    for (const el of scenes) {
      if (el.classList.contains("done")) continue;
      el.classList.add("primed");
      observer.observe(el);
    }
  }

  if (!panels.length) {
    const replayButtons = [...document.querySelectorAll("[data-replay-scene]")];
    function setup() {
      setupHomepage();
      for (const button of replayButtons) button.disabled = reduced.matches;
    }
    for (const button of replayButtons) {
      button.addEventListener("click", () => {
        play(
          scenes.filter(
            (scene) => scene.dataset.scene === button.dataset.replayScene,
          ),
        );
      });
    }
    for (const chapter of document.querySelectorAll(
      'details[name="game-week"]',
    )) {
      chapter.addEventListener("toggle", () => {
        const scene = chapter.querySelector(".scene.done");
        if (chapter.open && scene) play([scene]);
      });
    }
    setup();
    reduced.addEventListener("change", setup);
    return;
  }
  document.body.classList.add("enhanced");
  document.body.dataset.version = "rinkside";
  picker.addEventListener("change", () => select(picker.selectedIndex, true));
  prev.addEventListener("click", () => select(selected - 1, true));
  next.addEventListener("click", () => select(selected + 1, true));
  replay.addEventListener("click", playPair);
  for (const link of chapters) {
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      select(chapters.indexOf(link), true);
    });
  }
  for (const button of versions) {
    button.addEventListener("click", () => {
      document.body.dataset.version = button.dataset.version;
      for (const b of versions)
        b.setAttribute("aria-pressed", String(b === button));
      playPair();
    });
  }
  window.addEventListener("hashchange", fromHash);
  reduced.addEventListener("change", () => {
    replay.disabled = reduced.matches;
    playPair();
  });
  compact.addEventListener("change", playPair);
  fromHash();
})();
