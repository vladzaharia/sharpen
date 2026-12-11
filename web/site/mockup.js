(() => {
  const week = document.querySelector(".game-week");
  const chapters = [...week.querySelectorAll("details")];
  const namedDetails = "name" in HTMLDetailsElement.prototype;
  const bench = document.querySelector(".home-game figure");
  const reply = document.querySelector(".game-response");
  const status = reply.querySelector("[role=status]");
  const originalDescription = bench.getAttribute("aria-label");

  // Each chapter shares the same space for its film and caption.
  function showChapter(chapter) {
    if (!namedDetails) {
      for (const other of chapters) if (other !== chapter) other.open = false;
    }
    for (const item of chapters) {
      item
        .querySelector("summary")
        .setAttribute("aria-disabled", String(item === chapter));
    }
  }

  function openFragment() {
    const chapter = chapters.find((item) => `#${item.id}` === location.hash);
    if (!chapter) return;
    chapter.open = true;
    showChapter(chapter);
    week.scrollIntoView({ block: "start" });
  }

  for (const chapter of chapters) {
    chapter.querySelector("summary").addEventListener("click", (event) => {
      if (chapter.open) event.preventDefault();
    });
    chapter.addEventListener("toggle", () => {
      if (chapter.open) showChapter(chapter);
    });
  }
  showChapter(chapters.find((item) => item.open) ?? chapters[0]);
  week.classList.add("has-week");
  openFragment();
  window.addEventListener("hashchange", openFragment);

  reply.hidden = false;
  reply.addEventListener("change", ({ target }) => {
    if (!(target instanceof HTMLInputElement)) return;
    const playing = target.value === "In";
    bench.classList.remove("run", "primed");
    bench.classList.add("done");
    bench.dataset.goalie = playing ? "in" : "away";
    const description = `Dee replied ${target.value}. ${playing ? "12 in, including one goalie." : "11 in, no goalie."}`;
    status.textContent = description;
    bench.setAttribute("aria-label", description);
  });
  reply.querySelector("[data-replay-scene]").addEventListener("click", () => {
    reply.querySelector('input[value="In"]').checked = true;
    delete bench.dataset.goalie;
    bench.setAttribute("aria-label", originalDescription);
    status.textContent = "Replaying the bench. Dee is in.";
  });
})();
