// The approved link works on its own. Neither images nor an animation event
// can hold up navigation, even if the page never finishes loading.
(() => {
  const link = document.getElementById("continue");
  const onward = () => location.replace(link.href);
  if (!matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    onward();
    return;
  }
  const timer = setTimeout(onward, 1200);
  addEventListener("pagehide", () => clearTimeout(timer), { once: true });
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    clearTimeout(timer);
    onward();
  });
  addEventListener(
    "load",
    () => {
      document.querySelector(".sweater-turn").classList.add("turning");
    },
    { once: true },
  );
})();
