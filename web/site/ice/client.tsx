import { hydrateRoot } from "react-dom/client";
import { Example, type ExampleName } from "./example";
import { startStories } from "./stories";

for (const root of document.querySelectorAll<HTMLElement>("[data-example]")) {
  const name = root.dataset.example as ExampleName;
  hydrateRoot(root, <Example name={name} />, {
    identifierPrefix: `show-${name}-`,
  });
}
startStories();
