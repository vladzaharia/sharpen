import * as ui from "@sharpen/ui";
import { ChevronRight, Download, Search } from "lucide-react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { type Article, groups, hasRootBookmark, type Sources } from "./catalog";
import { previews as actions } from "./groups/actions-previews";
import { previews as charts } from "./groups/charts-previews";
import { previews as color } from "./groups/color-previews";
import { previews as dates } from "./groups/dates-previews";
import { previews as display } from "./groups/display-previews";
import { previews as files } from "./groups/files-previews";
import { previews as hockey } from "./groups/hockey-previews";
import { previews as ice } from "./groups/ice-previews";
import { previews as inputs } from "./groups/inputs-previews";
import { previews as media } from "./groups/media-previews";
import { previews as motion } from "./groups/motion-previews";
import { previews as navigation } from "./groups/navigation-previews";
import { previews as overlays } from "./groups/overlays-previews";
import { previews as stage } from "./groups/stage-previews";
import { previews as status } from "./groups/status-previews";
import { Guide } from "./guide";
import { previews as setup } from "./setup-previews";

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
  dates,
  color,
  stage,
  navigation,
  overlays,
  display,
  status,
  motion,
  charts,
  media,
  files,
  hockey,
  ice,
};
export const publicNames = Object.keys(ui);

function Finder() {
  return (
    <search className="kit-find" aria-label="Components">
      <label className="find__box">
        <span className="sr-only">Search components</span>
        <Search size={20} strokeWidth={2.5} aria-hidden />
        <input
          className="input"
          type="search"
          disabled
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="Search components"
        />
      </label>
      <output className="find__count" />
      <div className="nohits" hidden>
        <p>No components found</p>
        <button className="btn" type="button">
          Clear search
        </button>
      </div>
    </search>
  );
}

function Directory({
  paths,
  entries,
}: {
  paths: Paths;
  entries: DirectoryLinks;
}) {
  return (
    <nav className="kit-directory" aria-label="Components">
      {groups.map(({ key, title, examples }) => (
        <section key={key}>
          <h2 id={key} tabIndex={-1}>
            <a href={paths[key]}>
              {title}
              <ChevronRight size={22} aria-hidden />
            </a>
          </h2>
          <ul className="kit-parts">
            {entries[key].map(({ name, path }) => (
              <li key={name}>
                {path === paths.setup ? (
                  <a href={`#${name}`}>{name}</a>
                ) : (
                  <a id={name} href={`${path}#${name}`}>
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
      ? renderToStaticMarkup(<Finder />) +
        renderToStaticMarkup(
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
      ? { href: `${paths.stage}#source-game-jobs`, file: "GameJobs.tsx" }
      : key === "stage"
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
