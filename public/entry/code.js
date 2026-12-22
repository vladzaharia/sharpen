// Draws the eight digits of a mailed code over its field. The field works without this.
(() => {
  const input = document.querySelector("#sign-in-code");
  const submit = document.querySelector(`button[form="${input?.form?.id}"]`);
  if (!input || !submit) return;
  const slots = document.createElement("span");
  slots.className = "auth-slots";
  slots.setAttribute("aria-hidden", "true");
  slots.append(...Array.from({ length: 8 }, () => document.createElement("b")));
  input.parentElement.append(slots);
  input.parentElement.classList.add("has-slots");
  const draw = () => {
    [...slots.children].forEach((slot, at) => {
      slot.textContent = input.value[at] ?? "";
      slot.classList.toggle("is-at", at === Math.min(input.value.length, 7));
    });
    submit.disabled = input.value.length < 8;
  };
  input.addEventListener("input", draw);
  addEventListener("pageshow", draw);
  draw();
})();
