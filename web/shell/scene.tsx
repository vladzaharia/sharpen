import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import type { SceneName, SceneWords } from "../../src/copy";
import { SCENE_ART } from "../../src/scene-art";
import { SCENE_MARK, sceneMeasure } from "../../src/scene-page";
import { FrameContext } from "./frame";
import { useSaysNoSignal } from "./standing";

type Engine = {
  mount(root: Element): void;
  unmount(root: Element): void;
};
const engine = () => (globalThis as { ErrorPages?: Engine }).ErrorPages;

// The engine is fetched only when a page has gone wrong.
let loading: Promise<void> | undefined;
const load = () => {
  loading ??= new Promise<void>((done, fail) => {
    if (engine()) return done();
    const script = document.createElement("script");
    script.src = "/scenes.js";
    script.onload = () => done();
    script.onerror = () => {
      loading = undefined;
      script.remove();
      fail(new Error("scenes.js"));
    };
    document.head.appendChild(script);
  });
  return loading;
};

// A full page stands over the app's frame, which may not be reached behind it.
let covering = 0;
const cover = (by: number) => {
  covering += by;
  const app = document.getElementById("root");
  if (app) app.inert = covering > 0;
};

/** One error scene: in the app's frame where that stands, else the whole window, or a card where
 * a part of a page failed. `under` fills what a page's own title and views leave of it.
 * The same tree as `sceneMarkup` in src/scene-page.ts. */
export function Scene({
  scene,
  words,
  card,
  under,
  children,
  more,
  drawing,
}: {
  scene: SceneName;
  words: SceneWords;
  card?: boolean;
  under?: boolean;
  /** The way on, with the class "er__btn". */
  children: ReactNode;
  /** The quieter ways beside it. */
  more?: ReactNode;
  /** A still drawing of the app's own, in place of the scene's. It answers no press. */
  drawing?: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  // The app's own bar and places stay and work around a scene that stands in its frame.
  const part = card || under;
  const framed = useContext(FrameContext) !== null && !part;
  useSaysNoSignal(scene === "offline" && !card);
  const { n, m } = sceneMeasure(words.title);
  const heading = words.title.join(" ");
  useEffect(() => {
    const element = root.current;
    if (!element || element.querySelector(".er__stage--drawing")) return;
    let shown = true;
    // Without the script the still picture stands.
    load().then(
      () => shown && engine()?.mount(element),
      () => {},
    );
    return () => {
      shown = false;
      engine()?.unmount(element);
    };
  }, []);
  useLayoutEffect(() => {
    if (part) return;
    document.title = `${heading} · Sharpen`;
    root.current
      ?.querySelector<HTMLElement>("h1")
      ?.focus({ preventScroll: true });
    if (framed) return;
    cover(1);
    return () => cover(-1);
  }, [part, framed, heading]);
  const Heading = part ? "h2" : "h1";
  const title = (
    <Heading className="er__title" tabIndex={-1}>
      {words.title.map((text, line) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two fixed lines
        <Fragment key={line}>
          {line > 0 && " "}
          <span>
            {text.split(" ").map((word, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed words
              <Fragment key={index}>
                {index > 0 && " "}
                <b>{word}</b>
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </Heading>
  );
  const light =
    typeof document !== "undefined" &&
    document.documentElement.dataset.scheme === "light";
  const page = (
    <section
      ref={root}
      className="er"
      data-scene={scene}
      data-n={n}
      data-m={m}
      // No script fits the words over a still drawing: they say their own length.
      style={drawing ? ({ "--n": n, "--m": m } as CSSProperties) : undefined}
      data-form={card ? "card" : undefined}
      role={under ? "alert" : undefined}
      data-frame={framed || undefined}
      data-under={under || undefined}
      data-scheme={light ? "light" : undefined}
    >
      <link rel="stylesheet" href="/scenes.css" precedence="default" />
      <div className="er__page">
        <div
          className="er__head"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: the mark, fixed in this repository
          dangerouslySetInnerHTML={{
            __html: `${SCENE_MARK}<span>Sharpen</span>`,
          }}
        />
        <div className="er__field">
          {!card && title}
          <div className="er__world">
            {drawing ? (
              <div className="er__stage er__stage--drawing is-set">
                {drawing}
              </div>
            ) : (
              <button
                className="er__stage"
                type="button"
                aria-label={words.press}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: the still picture, fixed in this repository
                dangerouslySetInnerHTML={{ __html: SCENE_ART[scene] }}
              />
            )}
          </div>
        </div>
        {card && title}
        <div className="er__foot">
          <p className="er__line">{words.line}</p>
          <div className="er__acts">{children}</div>
          {more && <div className="er__more">{more}</div>}
        </div>
      </div>
    </section>
  );
  if (part || framed || typeof document === "undefined") return page;
  return createPortal(<div className="er-cover">{page}</div>, document.body);
}
