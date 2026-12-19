// Render at build time from the public package. Only the component examples need React in the browser.
import {
  Button,
  ComponentProvider,
  FrameHeader,
  IconButton,
  Panel,
} from "@sharpen/ui";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Info,
  List,
  Menu,
  Search,
  TriangleAlert,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../../src/core/app-names";

export { messageExamples } from "./message";

import { Replay, type Story } from "../site/ice/replay";

type Link = { path: string; title: string; aliases?: string; members?: string };
type Group = { key: string; name: string; pages: Link[] };
type FrameProps = {
  page: Link & { group: string };
  groups: Group[];
  toc: [string, string][];
  hasShots: boolean;
};

const roles: [AppId, string, string][] = [
  ["player", "Players", "/docs/player"],
  ["gameday", "Captains and Alternates", "/docs/captain"],
  ["sharpening", "Sharpeners", "/docs/player/sharpeners"],
  ["dashboard", "Managers and administrators", "/docs/admin"],
];

function Mark({ app = "launcher" }: { app?: AppId | "launcher" }) {
  return (
    <img width="34" height="34" src={interfaceMarkPath(app, "snow")} alt="" />
  );
}

export function directory(groups: Group[]) {
  return renderToStaticMarkup(
    <nav className="directory" id="who-works-where" aria-label="Guide index">
      <Panel title="By role">
        <ul>
          {roles.map(([app, role, path]) => (
            <li key={path}>
              <a className="role-link" href={path}>
                <Mark app={app} />
                <strong>{role}</strong>
                <span>{APP_NAMES[app]}</span>
              </a>
            </li>
          ))}
        </ul>
      </Panel>
      {groups
        .filter(({ key }) =>
          ["start", "personal", "discord", "development"].includes(key),
        )
        .map(({ key, name, pages }) => (
          <Panel key={key} title={name} className={`directory-${key}`}>
            <ul>
              {pages.map(({ title, path }) => (
                <li key={path}>
                  <a href={path}>{title}</a>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
    </nav>,
  );
}

function Top() {
  return (
    <FrameHeader className="top">
      <a className="lockup" href="/" aria-label="Sharpen">
        <Mark />
        <span className="display">Sharpen</span>
      </a>
      <Button
        variant="quiet"
        className="open"
        aria-label="Guides"
        popoverTarget="drawer"
      >
        <Menu aria-hidden size={20} />
        <span>Guides</span>
      </Button>
      <a
        className="open button button--quiet"
        href="#drawer"
        aria-label="Guides"
      >
        <Menu aria-hidden size={20} />
        <span>Guides</span>
      </a>
      <a className="guide-home" href="/docs">
        Guides
      </a>
      <a className="button button--quiet signin" href="{{signin}}">
        Sign in
      </a>
      <a className="button button--primary add" href="{{install}}">
        Add to Discord
      </a>
    </FrameHeader>
  );
}

function Close({ target }: { target: string }) {
  return (
    <>
      <a className="back-guide button button--quiet" href="#main">
        Back to guide
      </a>
      <IconButton
        label="Close"
        variant="quiet"
        className="x"
        popoverTarget={target}
        popoverTargetAction="hide"
      >
        <X aria-hidden size={21} />
      </IconButton>
    </>
  );
}

function GuideList({ groups, page }: Pick<FrameProps, "groups" | "page">) {
  const current = (path: string) => (page.path === path ? "page" : undefined);
  return (
    <nav className="side" aria-label="Guides" id="drawer">
      <div className="guide-tools">
        <search>
          <label>
            <Search size={18} aria-hidden />
            <span className="sr">Find a guide</span>
            <input type="search" placeholder="Find a guide" />
          </label>
        </search>
        <Close target="drawer" />
      </div>
      <a href="/docs" className="all-guides" aria-current={current("/docs")}>
        <BookOpen aria-hidden size={18} />
        All guides
      </a>
      {groups.map(({ name, key, pages }) => {
        const only = pages.length === 1 ? pages[0] : null;
        if (only)
          return (
            <a
              key={key}
              href={only.path}
              aria-current={current(only.path)}
              data-name={name}
              data-aliases={[only.title, only.aliases].join(", ")}
            >
              {key === "sharpeners" ? name : only.title}
            </a>
          );
        const id = `guide-${key}`;
        return (
          <div className="guide-group" key={key} data-name={name}>
            <h2>
              <span>{name}</span>
              <Button
                variant="quiet"
                aria-expanded={page.group === key}
                aria-controls={id}
              >
                {name}
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <use href="#i-right" />
                </svg>
              </Button>
            </h2>
            <ul id={id}>
              {pages.map(({ path, title, aliases, members }) => (
                <li key={path} data-aliases={aliases} data-members={members}>
                  <a href={path} aria-current={current(path)}>
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="sr" role="status" />
      <div className="no-guides" hidden>
        <p>No guides found.</p>
        <Button>Clear search</Button>
      </div>
    </nav>
  );
}

function Contents({ toc }: Pick<FrameProps, "toc">) {
  return (
    <nav className="toc" aria-label="On this page" id="contents">
      <div>
        <p>On this page</p>
        <Close target="contents" />
      </div>
      <ul>
        {toc.map(([id, title]) => (
          <li key={id}>
            <a href={`#${id}`}>{title}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Viewer() {
  return (
    <dialog className="lb" id="lb" aria-label="Screenshot" closedby="any">
      <form method="dialog">
        <IconButton className="magnify" aria-pressed="false" label="Zoom">
          <ZoomIn aria-hidden size={21} />
          <ZoomOut aria-hidden size={21} />
        </IconButton>
        <IconButton label="Close" type="submit" className="x">
          <X aria-hidden size={21} />
        </IconButton>
      </form>
      <section aria-label="Image">
        <img alt="" />
      </section>
    </dialog>
  );
}

export function frame({ page, groups, toc, hasShots }: FrameProps) {
  const home = page.path === "/docs";
  const app = (Object.keys(APP_NAMES) as AppId[]).find(
    (key) => APP_NAMES[key] === page.title,
  );
  return renderToStaticMarkup(
    <ComponentProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Top />
      <div className={home ? "guide-layout index" : "guide-layout"}>
        <GuideList page={page} groups={groups} />
        <main className="guide-main">
          <article>
            <div className="guide-heading">
              <h1 id="main" tabIndex={-1}>
                {app && <Mark app={app} />}
                {page.title}
              </h1>
              {toc.length > 0 && (
                <>
                  <a
                    className="jump button button--secondary icon-button"
                    href="#contents"
                    aria-label="On this page"
                  >
                    <List aria-hidden size={22} />
                    <span>On this page</span>
                  </a>
                  <IconButton
                    className="jump"
                    popoverTarget="contents"
                    label="On this page"
                  >
                    <List aria-hidden size={22} />
                    <span>On this page</span>
                  </IconButton>
                </>
              )}
            </div>
            {"{{slot:body}}"}
          </article>
          {"{{slot:pager}}"}
        </main>
        {toc.length > 0 && <Contents toc={toc} />}
      </div>
      <footer className="foot">
        <nav aria-label="Legal and support">
          <a href="/docs">Guides</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href="mailto:support@sharpen.here">
            support@
            <wbr />
            sharpen.here
          </a>
        </nav>
      </footer>
      {hasShots && <Viewer />}
    </ComponentProvider>,
  );
}

export function replay(name: Story) {
  return renderToStaticMarkup(<Replay name={name} />);
}

// The bot in the Discord examples keeps the same artwork as the bot itself.
export function symbols(markup: string) {
  const icons = {
    left: ChevronLeft,
    right: ChevronRight,
    down: ChevronDown,
    copy: Copy,
    check: Check,
    ext: ExternalLink,
    info: Info,
    alert: TriangleAlert,
    x: X,
  };
  return [
    markup.includes('href="#bot"')
      ? '<symbol id="bot" viewBox="0 0 64 64"><image width="64" height="64" href="/icon.svg"/></symbol>'
      : "",
    ...Object.entries(icons)
      .filter(([name]) => markup.includes(`href="#i-${name}"`))
      .map(([name, Icon]) =>
        renderToStaticMarkup(<Icon id={`i-${name}`} />)
          .replace("<svg ", "<symbol ")
          .replace("</svg>", "</symbol>"),
      ),
  ].join("");
}
