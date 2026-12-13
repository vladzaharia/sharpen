import { hydrateRoot } from "react-dom/client";
import { type Gallery, Guide } from "./guide";

function followBookmark() {
  // A deferred script can run before the browser applies :target.
  const target = document.getElementById(location.hash.slice(1));
  if (
    target instanceof HTMLAnchorElement &&
    target.matches(".kit-directory a[data-moved]") &&
    target.origin === location.origin &&
    target.hash === location.hash
  )
    location.replace(target.href);
}

export function hydrate({
  examples,
  previews,
}: Pick<Gallery, "examples" | "previews">) {
  const root = document.getElementById("ui-examples");
  if (!root) return;
  if (document.querySelector(".kit-directory")) {
    followBookmark();
    addEventListener("hashchange", followBookmark);
  }
  // Reuse static source text and the link resolved by the Guide host.
  const sources = Object.fromEntries(
    Array.from(
      root.querySelectorAll<HTMLElement>("code[data-source]"),
      (code) => [code.dataset.source, code.textContent ?? ""],
    ),
  );
  const link = root.querySelector<HTMLAnchorElement>("a[data-related]");
  const related = link
    ? { href: link.getAttribute("href") ?? "", file: link.textContent ?? "" }
    : undefined;
  hydrateRoot(root, <Guide {...{ examples, previews, sources, related }} />);
}
