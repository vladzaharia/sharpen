import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { articles } from "../../web/docs/development/catalog.ts";
import { topics } from "../../web/docs/development/components.ts";
import { paints, SLOPE, springs, volumes } from "./src/tokens.ts";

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

// When to reach for a part. One line each.
const parts = {
  Band: "the head of a place; low for a list, a table or settings",
  Page: "what stands under a band",
  Group: "a heading with its content, without a box",
  Empty: "one line that states there is nothing, with what to do",
  Pending: "ghosts for a first load; never over content",
  Failure: "a read or write failed; above the content, never in its place",
  Notice: "a message that stays with the content",
  Fault: "a row of what needs fixing, with the fix beside it",
};

/** Volume, paint, slope and springs, with their numbers from the tokens. */
function system() {
  return [
    "## The system",
    "",
    `Volume is how strongly the page speaks: ${Object.keys(volumes).join(", ")}. Set data-volume on the root or on a part; inside another volume only a quieter one.`,
    `Paint is the color pair a field stands on: ${Object.keys(paints).join(", ")}, or a team's own hex through paintProps. Text on a paint uses its ink.`,
    `The slope is ${SLOPE} degrees. Cut edges and lines that stand alone climb it; rows, forms, buttons and paragraphs are level.`,
    `Springs (mass, stiffness, damping): ${Object.entries(springs)
      .map(
        ([name, { mass, stiffness, damping }]) =>
          `${name} ${mass}, ${stiffness}, ${damping}`,
      )
      .join("; ")}.`,
    "",
    "## Parts",
    "",
    ...Object.entries(parts).map(([name, use]) => `- ${name}: ${use}`),
  ].join("\n");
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

If an example imports lucide-react, declare it as a direct dependency of your app.

The BagLabel.tsx example uses uqr 0.1.3. QRCode renders a boolean matrix from your encoder.

## Implementation

- [Agent instructions](${url(resources.instructions)})
- [Typed examples and API reference](${url(resources.examples)})
- [Package archive](${url(resources.archive)}) for an existing app
- [Starter ZIP](${url(resources.starter)}) for a new Vite app with the package and all typed examples in \`examples/\`

${system()}

${contents.join("\n\n")}
`;
}
