import * as ui from "@sharpen/ui";
import { ChevronRight, Download, Search } from "lucide-react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { type Article, groups, hasRootBookmark, type Sources } from "./catalog";
import { previews as actions } from "./groups/actions-previews";
import { previews as charts } from "./groups/charts-previews";
import { previews as color } from "./groups/color-previews";
import { previews as conversation } from "./groups/conversation-previews";
import { previews as data } from "./groups/data-previews";
import { previews as dates } from "./groups/dates-previews";
import { previews as display } from "./groups/display-previews";
import { previews as editor } from "./groups/editor-previews";
import { previews as fields } from "./groups/fields-previews";
import { previews as files } from "./groups/files-previews";
import { previews as hockey } from "./groups/hockey-previews";
import { previews as inputs } from "./groups/inputs-previews";
import { previews as maps } from "./groups/maps-previews";
import { previews as media } from "./groups/media-previews";
import { previews as navigation } from "./groups/navigation-previews";
import { previews as overlays } from "./groups/overlays-previews";
import { previews as selection } from "./groups/selection-previews";
import { previews as status } from "./groups/status-previews";
import { previews as structure } from "./groups/structure-previews";
import { previews as transitions } from "./groups/transitions-previews";
import { previews as typography } from "./groups/typography-previews";
import { previews as utilities } from "./groups/utilities-previews";
import { Guide } from "./guide";
import { directoryTerms } from "./search-terms";
import { previews as setup } from "./setup";

type Links = Record<
  "archive" | "starter" | "examples" | "instructions" | "index" | "guide",
  string
>;
type Paths = Record<Article["key"], string>;
type DirectoryLinks = Record<
  (typeof groups)[number]["key"],
  { name: string; path: string }[]
>;

const galleries = {
  setup,
  inputs,
  actions,
  fields,
  selection,
  dates,
  color,
  navigation,
  overlays,
  display,
  typography,
  status,
  data,
  structure,
  charts,
  media,
  maps,
  files,
  editor,
  conversation,
  transitions,
  utilities,
  hockey,
};
export const publicNames = Object.keys(ui);

function Directory({
  paths,
  entries,
}: {
  paths: Paths;
  entries: DirectoryLinks;
}) {
  return (
    <nav className="kit-directory" aria-label="Components">
      <search className="kit-find" aria-label="Components">
        <label>
          <Search size={18} aria-hidden />
          <span className="sr-only">Find a component</span>
          <input
            type="search"
            disabled
            autoComplete="off"
            placeholder="Find a component"
          />
        </label>
        <output className="sr-only" />
        <div hidden>
          <span>No components found</span>
          <ui.Button variant="quiet">Clear</ui.Button>
        </div>
      </search>
      {groups.map(({ key, title, examples }) => (
        <section key={key}>
          <h2 id={key} tabIndex={-1}>
            <a href={paths[key]}>
              {title}
              <ChevronRight size={18} aria-hidden />
            </a>
          </h2>
          <ul>
            {entries[key].map(({ name, path }) => (
              <li key={name} data-terms={directoryTerms.get(name)}>
                {path === paths.setup ? (
                  <a href={`#${name}`}>{name}</a>
                ) : (
                  <a id={name} data-moved="" href={`${path}#${name}`}>
                    {name}
                  </a>
                )}
              </li>
            ))}
          </ul>
          {examples.filter(hasRootBookmark).flatMap(({ id, title, file }) =>
            [id, `source-${id}`, `code-${id}`].map((anchor) => (
              <a
                key={anchor}
                className="kit-bookmark"
                data-moved=""
                id={anchor}
                href={`${paths[key]}#${anchor}`}
              >
                {anchor === id ? title : file}
              </a>
            )),
          )}
        </section>
      ))}
    </nav>
  );
}

export function render(
  article: Article,
  version: string,
  links: Links,
  paths: Paths,
  sources: Sources,
  entries: DirectoryLinks,
) {
  const { key, examples } = article;
  const files =
    key === "setup"
      ? renderToStaticMarkup(
          <nav className="kit-files" aria-label="SharpenUI files">
            <a
              className="button button--secondary"
              href={links.archive}
              download
            >
              <Download size={17} aria-hidden />
              Download {version}
            </a>
            <a href={links.starter} download>
              Starter ZIP
            </a>
            <div>
              <a href={links.examples}>Examples.md</a>
              <a href={links.instructions}>AGENTS.md</a>
              <a href={links.index}>llms.txt</a>
            </div>
          </nav>,
        )
      : "";
  const related =
    key === "setup"
      ? { href: `${paths.hockey}#source-game-reply`, file: "GameReply.tsx" }
      : key === "hockey"
        ? { href: `${links.guide}#source-setup`, file: "main.tsx" }
        : undefined;
  const live = renderToString(
    <Guide
      examples={examples}
      previews={galleries[key]}
      sources={sources}
      related={related}
    />,
  );
  const directory =
    key === "setup"
      ? renderToStaticMarkup(<Directory paths={paths} entries={entries} />)
      : "";
  return `${files}<div id="ui-examples">${live}</div>${directory}`;
}
