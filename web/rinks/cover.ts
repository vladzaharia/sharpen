import { type RefObject, useLayoutEffect } from "react";

const PANE = ".shell-side--touches";
const OWN = ".rinks-panels, .rinks-all__list";

/** Until the shell knows of a page over a page: what the guide was opened from keeps its state
 * out of sight, and the header takes the colors of the plan under it. */
export function useCover(
  guide: RefObject<HTMLElement | null>,
  { over, wing }: { over?: boolean; wing?: string },
) {
  useLayoutEffect(() => {
    const own = guide.current;
    const shell = own?.closest<HTMLElement>(".shell-shell");
    if (!own || !shell) return;
    const hidden = new Set<HTMLElement>();
    const sides = shell.querySelectorAll<HTMLElement>(".shell-header__side");
    const phone = matchMedia("(max-width: 47.99em)");

    const hide = () => {
      if (!over) return;
      const below = [...(own.parentElement?.children ?? [])].filter(
        (page) => page !== own,
      );
      const panes = [...shell.querySelectorAll(PANE)].filter(
        (pane) => !pane.querySelector(OWN),
      );
      for (const page of [...below, ...panes])
        if (page instanceof HTMLElement && !hidden.has(page)) {
          hidden.add(page);
          page.style.display = "none";
        }
    };
    const paint = () => {
      const plan = own.querySelector("[data-paint=black]");
      const color = (name: string, page: string) => {
        if (phone.matches && plan)
          return getComputedStyle(plan).getPropertyValue(name);
        return over ? `var(${page})` : "";
      };
      for (const side of sides) {
        side.style.setProperty("--ink", color("--paint-ink", "--snow"));
        side.style.setProperty("--block", color("--paint", "--ground"));
      }
    };

    hide();
    paint();
    const watch = new MutationObserver(hide);
    if (over) watch.observe(shell, { childList: true, subtree: true });
    phone.addEventListener("change", paint);
    return () => {
      watch.disconnect();
      phone.removeEventListener("change", paint);
      for (const page of hidden) page.style.removeProperty("display");
      for (const side of sides) {
        side.style.removeProperty("--ink");
        side.style.removeProperty("--block");
      }
    };
  }, [guide, over]);

  useLayoutEffect(() => {
    const { style } = document.documentElement;
    if (!wing) return;
    style.setProperty("--wing", wing);
    return () => {
      style.removeProperty("--wing");
    };
  }, [wing]);
}
