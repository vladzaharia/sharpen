import { FrameHeader } from "@sharpen/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { productHead } from "../../../src/core/app-head";
import { APP_NAMES, appGround } from "../../../src/core/app-names";
import { linkTo, mark } from "./common";

const titles = {
  bot: "SharpenBot",
  emojis: "Emojis",
  privacy: "Privacy",
  terms: "Terms",
};

export function supportPage(id: keyof typeof titles, article: string) {
  const gallery = id === "emojis";
  const html = renderToStaticMarkup(
    <html lang="en" data-sharpen-ui="">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <meta name="color-scheme" content="dark" />
        <meta name="theme-color" content={appGround("launcher")} />
        <title>{`${titles[id]} · Sharpen`}</title>
        {["archivo", "inter"].map((name) => (
          <link
            key={name}
            rel="preload"
            href={`/fonts/${name}-latin.woff2`}
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
        ))}
        <link rel="stylesheet" href="/access.css" />
        {gallery && <script type="module" src="/emojis.js" />}
      </head>
      <body className="support-page">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <FrameHeader>
          <a
            className="site-lockup display"
            aria-label="Sharpen"
            href={linkTo("/")}
          >
            <img src={mark()} alt="" width={32} height={32} />
            <span>Sharpen</span>
          </a>
          <a className="button button--quiet" href={linkTo("/docs")}>
            Guides
          </a>
          <a
            className="button button--secondary"
            href={linkTo(gallery ? "/dashboard" : "/signin")}
          >
            {gallery ? APP_NAMES.dashboard : "Sign in"}
          </a>
        </FrameHeader>
        {"{{article}}"}
        <footer className="site-foot">
          <div className="site-wrap">
            <nav aria-label="Legal and support">
              <a href={linkTo("/terms")}>Terms</a>
              <a href={linkTo("/privacy")}>Privacy</a>
              <a href="mailto:support@sharpen.here">support@sharpen.here</a>
            </nav>
          </div>
        </footer>
        {gallery && (
          <noscript>Enable JavaScript to view the emoji gallery.</noscript>
        )}
      </body>
    </html>,
  );
  return `<!doctype html>${html}`
    .replace("</head>", () => `${productHead("launcher")}</head>`)
    .replace("{{article}}", () => article);
}
