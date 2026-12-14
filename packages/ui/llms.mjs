import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { articles } from "../../web/docs/development/catalog.ts";
import { topics } from "../../web/docs/development/components.ts";

const guide = "/docs/development/sharpen-ui";
export const resources = {
  guide,
  examples: `${guide}.md`,
  archive: `${guide}.tgz`,
  starter: `${guide}-starter.zip`,
  instructions: "/docs/development/AGENTS.md",
  index: "/docs/llms.txt",
};

export const articlePath = (key) =>
  key === "setup" ? guide : `${guide}/${key}`;

const url = (path) => publicUrl(path, CANONICAL_ORIGIN);

export function componentLinks(key, examples) {
  const path = articlePath(key);
  return [...topics(examples)].map(
    ([name, demos]) =>
      `- [${name}](${url(`${path}#${name}`)}) · ${demos.map(({ title }) => title).join(", ")}`,
  );
}

export function llms() {
  const contents = articles.map(({ key, title, examples }) => {
    const path = articlePath(key);
    return [
      `## [${title}](${url(path)})`,
      "",
      ...componentLinks(key, examples),
    ].join("\n");
  });
  return `# SharpenUI

> React components, styles and typed hockey examples for @sharpen/ui.

Use React 19 and React DOM 19. Import from @sharpen/ui, load @sharpen/ui/styles.css once and set data-sharpen-ui on the document root. Use one React root and one ComponentProvider per page. To render elsewhere on the page, use createPortal from react-dom inside the provider.

The media examples import their images, clips and captions as data URLs from @sharpen/ui/example-media. Replace them with your own URLs in production.

If an example imports lucide-react, declare it as a direct dependency of your app.

The BagLabel.tsx example uses uqr 0.1.3. QRCode renders a boolean matrix from your encoder.

## Implementation

- [Agent instructions](${url(resources.instructions)})
- [Typed examples and API reference](${url(resources.examples)})
- [Package archive](${url(resources.archive)}) for an existing app
- [Starter ZIP](${url(resources.starter)}) for a new Vite app with the package and all typed examples in \`examples/\`

${contents.join("\n\n")}
`;
}
