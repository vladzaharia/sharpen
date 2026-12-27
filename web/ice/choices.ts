export function menu<T extends string>(
  label: string,
  options: Record<T, string>,
  to: (id: T) => void,
) {
  const input = document.createElement("select");
  input.setAttribute("aria-label", label);
  for (const key of Object.keys(options) as T[])
    input.add(new Option(options[key], key));
  input.addEventListener("change", () => to(input.value as T));
  return input;
}
export function button(title: string, click: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = title;
  b.addEventListener("click", click);
  return b;
}

export function press(control: HTMLButtonElement, on: boolean) {
  control.setAttribute("aria-pressed", String(on));
}
