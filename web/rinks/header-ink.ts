import { type RefObject, useLayoutEffect } from "react";

/** On a phone the header takes the colors of the plan under it. */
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
    const paint = () => {
      const color = (name: string) =>
        phone.matches ? getComputedStyle(plan).getPropertyValue(name) : "";
      for (const side of sides) {
        side.style.setProperty("--ink", color("--paint-ink"));
        side.style.setProperty("--block", color("--paint"));
      }
    };
    paint();
    phone.addEventListener("change", paint);
    return () => {
      phone.removeEventListener("change", paint);
      for (const side of sides) {
        side.style.removeProperty("--ink");
        side.style.removeProperty("--block");
      }
    };
  }, [guide, page]);
}
