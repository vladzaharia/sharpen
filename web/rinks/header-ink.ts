import { type RefObject, useLayoutEffect } from "react";

/** Where the header stands on the plan it takes its colors: all of it on a phone, its right
 * side beside the menu, nothing beside the pane. */
export function useHeaderInk(
  guide: RefObject<HTMLElement | null>,
  page: boolean,
) {
  useLayoutEffect(() => {
    if (!page) return;
    const own = guide.current;
    const shell = own?.closest<HTMLElement>(".shell-shell");
    const plan = own?.querySelector("[data-paint=black]");
    if (!shell || !plan) return;
    const sides = shell.querySelectorAll<HTMLElement>(".shell-header__side");
    const phone = matchMedia("(max-width: 47.99em)");
    const narrow = matchMedia("(max-width: 68.74em)");
    const paint = () => {
      for (const side of sides) {
        const over =
          phone.matches ||
          (narrow.matches &&
            side.classList.contains("shell-header__side--right"));
        const color = (name: string) =>
          over ? getComputedStyle(plan).getPropertyValue(name) : "";
        side.toggleAttribute("data-over-dark", over);
        side.style.setProperty("--ink", color("--paint-ink"));
        side.style.setProperty("--block", color("--paint"));
      }
    };
    paint();
    phone.addEventListener("change", paint);
    narrow.addEventListener("change", paint);
    return () => {
      phone.removeEventListener("change", paint);
      narrow.removeEventListener("change", paint);
      for (const side of sides) {
        side.removeAttribute("data-over-dark");
        side.style.removeProperty("--ink");
        side.style.removeProperty("--block");
      }
    };
  }, [guide, page]);
}
