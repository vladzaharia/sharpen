import { hydrateRoot } from "react-dom/client";
import type { Sources } from "./catalog";
import { Guide } from "./guide";

const root = document.getElementById("ui-examples");
if (root) {
  // The same source text is already in the static article, including when
  // scripts are disabled. Do not ship another copy in the JavaScript.
  const sources = Object.fromEntries(
    Array.from(
      root.querySelectorAll<HTMLElement>("code[data-source]"),
      (code) => [code.dataset.source, code.textContent],
    ),
  ) as Sources;
  hydrateRoot(root, <Guide sources={sources} />);
}
