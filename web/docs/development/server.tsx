import * as ui from "@sharpen/ui";
import { Download } from "lucide-react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Sources } from "./catalog";
import { Guide } from "./guide";

type Resources = Record<
  "archive" | "examples" | "instructions" | "index",
  string
>;

export const publicNames = Object.keys(ui);

export function render(version: string, links: Resources, sources: Sources) {
  const downloads = renderToStaticMarkup(
    <nav className="kit-files" aria-label="SharpenUI files">
      <a className="button button--secondary" href={links.archive} download>
        <Download size={17} aria-hidden />
        Download {version}
      </a>
      <a href={links.examples}>Examples.md</a>
      <a href={links.instructions}>AGENTS.md</a>
      <a href={links.index}>llms.txt</a>
    </nav>,
  );
  const examples = renderToString(<Guide sources={sources} />);
  return `${downloads}<div id="ui-examples">${examples}</div>`;
}
