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
  const theme = document.getElementById("theme-open");
  const picker = document.getElementById("theme-picker");
  const form = picker.querySelector("form");
  let choosing = false;
  theme.hidden = false;
  // Opening the picker holds the page until it is closed.
  // showModal() and close() rather than commandfor, which older browsers lack.
  theme.removeAttribute("commandfor");
  theme.addEventListener("click", () => {
    clearTimeout(timer);
    picker.showModal();
  });
  const cancel = form.querySelector('[type="button"]');
  cancel.removeAttribute("commandfor");
  cancel.addEventListener("click", () => picker.close());
  picker.addEventListener("close", () => {
    if (!choosing) onward();
  });
  // Saved in the background: this page sends no referrer, so a posted form
  // would arrive with no origin and be refused.
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    choosing = true;
    fetch(form.action, {
      method: "POST",
      body: new URLSearchParams(new FormData(form)),
      redirect: "manual",
    })
      .catch(() => {})
      .then(onward);
  });
  addEventListener("pagehide", () => clearTimeout(timer), { once: true });
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    clearTimeout(timer);
    onward();
  });
})();
