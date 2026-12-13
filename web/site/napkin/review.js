(() => {
  const review = document.querySelector(".np-review");
  const choices = Array.from(review.querySelectorAll('input[name="napkin"]'));
  const stage = review.querySelector(".np-stage");
  const replay = review.querySelector(".np-replay");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let onScreen = false;

  const selected = () => choices.find((input) => input.checked).value;
  const active = () => stage.querySelector(`[data-cut="${selected()}"]`);
  const sync = () => {
    review.classList.toggle("np-on", !reduced.matches);
    review.classList.toggle(
      "np-running",
      onScreen && !document.hidden && !reduced.matches,
    );
    replay.disabled = reduced.matches;
  };
  const restart = () => {
    if (reduced.matches) return;
    const panel = active();
    const original = panel.querySelector(".smart");
    if (original && onScreen) original.classList.add("done");
    for (const animation of panel.getAnimations({ subtree: true })) {
      animation.currentTime = 0;
      if (onScreen && !document.hidden) animation.play();
    }
  };
  const readLink = () => {
    const value = new URL(location.href).searchParams.get("take");
    (choices.find((input) => input.value === value) || choices[0]).checked =
      true;
    restart();
  };
  review.querySelector(".np-picker").addEventListener("change", () => {
    const url = new URL(location.href);
    url.searchParams.set("take", selected());
    url.hash = "hone";
    history.pushState(null, "", url);
    restart();
  });
  replay.hidden = false;
  replay.addEventListener("click", restart);
  window.addEventListener("popstate", readLink);
  reduced.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      (entries) => {
        // A hash jump can deliver the first hidden and visible frames together.
        onScreen = entries.at(-1).intersectionRatio >= 0.5;
        sync();
      },
      { threshold: [0, 0.5] },
    ).observe(stage);
  } else {
    onScreen = true;
  }
  readLink();
  sync();
})();
