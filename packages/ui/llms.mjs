import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";

const guide = "/docs/development/sharpen-ui";
export const resources = {
  guide,
  examples: `${guide}.md`,
  archive: `${guide}.tgz`,
  instructions: "/docs/development/AGENTS.md",
  index: "/docs/llms.txt",
};

export function llms() {
  const url = (path) => publicUrl(path, CANONICAL_ORIGIN);
  return `# SharpenUI

> React components, styles and typed hockey examples for @sharpen/ui.

Use React 19 and React DOM 19. Import from @sharpen/ui, load @sharpen/ui/styles.css once and set data-sharpen-ui on the document root. Use one React root and one ComponentProvider per page. To render elsewhere on the page, use createPortal from react-dom inside the provider.

## Implementation

- [Agent instructions](${url(resources.instructions)})
- [Typed examples and API reference](${url(resources.examples)})
- [Interactive guide](${url(guide)})
- [Package archive](${url(resources.archive)})

## Examples

- [Game reply](${url(`${guide}#game-reply`)})
- [Setup](${url(`${guide}#setup`)})
- [Sub offers](${url(`${guide}#sub-offers`)})
- [Forms](${url(`${guide}#forms`)})
- [Dialogs](${url(`${guide}#dialogs`)})
- [Tables and jerseys](${url(`${guide}#tables-and-jerseys`)})
- [Team colors](${url(`${guide}#team-colors`)})
- [Motion](${url(`${guide}#motion`)})
- [App frame](${url(`${guide}#app-frame`)})
`;
}
