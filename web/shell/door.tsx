import { ChevronDown, Ellipsis } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { paintProps } from "../../packages/ui/src/paint";
import { media } from "../../packages/ui/src/tokens";
import { interfaceMarkPath } from "../../src/core/app-names";
import { ProductIcon } from "../product-icon";
import { PaneContext } from "./frame";
import type { Opener } from "./header";
import { type Signal, SignalStrip } from "./signal";
import { type Field, type Stage, StageContext } from "./stage";
import { useArrivals, useMedia, useStrip, useStripRoom } from "./standing";

const NAME = "Sharpen";
const name = (title: string) => {
  document.title = `${title} · ${NAME}`;
};

/** The frame of the pages outside an app: the Sharpen mark, the server under it, up to three
 * actions, the page and its footer. Neither bar nor places. `Place` stands in it as in `Shell`.
 * From 1100 px what is open stands beside them all, in a pane of its own. */
export function Door({
  switcher,
  back,
  server,
  actions,
  footer,
  signal,
  children,
}: {
  /** Where the page is not the list of apps: the mark opens the other apps, as in their headers. */
  switcher?: Opener;
  /** The way back from a second page. A phone shows it in the bar. */
  back?: ReactNode;
  server?: ReactNode;
  /** Buttons and links with a sign and a word, three at most. On a phone they are under "More". */
  actions?: ReactNode;
  footer?: ReactNode;
  signal: Signal;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const more = useId();
  const [top, setTop] = useState<Field | null>(null);
  const [said, setSaid] = useState("");
  const strip = useStrip(signal.on, signal.waiting);
  useStripRoom(root, strip.shown);
  const three = useMedia(media.three);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const pane = useMemo(
    () => ({ pane: three ? aside : null, quiet: null }),
    [three, aside],
  );
  useLayoutEffect(() => {
    const { documentElement: page } = document;
    page.classList.add("shell-door__page");
    return () => page.classList.remove("shell-door__page");
  }, []);
  const arrivals = useArrivals(root, main, () => setSaid(""), setSaid);
  const [stage] = useState<Stage>(() => ({
    name,
    setTop,
    // No place has anything of its own beside it here.
    setLit: () => {},
    setQuiet: () => {},
    arrive(title, heading) {
      name(title);
      arrivals.arrive(title, heading);
    },
  }));
  const field = top ? paintProps(top.paint, top.quiet) : {};
  const mark = (
    <span
      className="shell-door__mark"
      style={{ "--mark": `url("${interfaceMarkPath()}")` } as CSSProperties}
    >
      <ProductIcon app="launcher" alt="" width="26" height="26" />
    </span>
  );
  return (
    <PaneContext value={pane}>
      <StageContext value={stage}>
        <div
          ref={root}
          className="shell-door"
          data-strip={strip.shown || undefined}
          onClickCapture={(event) => arrivals.press(event.target)}
        >
          <button
            type="button"
            className="shell-door__skip"
            onClick={() =>
              (main.current?.querySelector("h1") ?? main.current)?.focus()
            }
          >
            Skip to page
          </button>
          <header {...field} className="shell-door__head">
            {back && <div className="shell-door__back">{back}</div>}
            {switcher ? (
              <button
                ref={switcher.ref}
                type="button"
                className="shell-door__switch"
                data-tour="shell-apps"
                aria-label={`${NAME}, switch app`}
                aria-haspopup="dialog"
                aria-expanded={!!switcher.open}
                onClick={switcher.onPress}
              >
                {mark}
                <ChevronDown aria-hidden="true" />
              </button>
            ) : (
              mark
            )}
            <div className="shell-door__name">
              <b>{NAME}</b>
              {server && <div className="shell-door__server">{server}</div>}
            </div>
            {actions && (
              <>
                <button
                  type="button"
                  className="shell-door__more"
                  aria-label="More"
                  popoverTarget={more}
                >
                  <Ellipsis aria-hidden="true" />
                </button>
                {/* One set of actions: a menu on a phone, a row from 768 px. */}
                <div
                  id={more}
                  className="shell-door__actions"
                  popover="auto"
                  // Out of the menu before the action runs: what it opens hands
                  // focus back to something still on the screen.
                  onClickCapture={(event) => {
                    const list = event.currentTarget;
                    if (!list.matches(":popover-open")) return;
                    list.hidePopover();
                    (list.previousElementSibling as HTMLElement).focus();
                  }}
                >
                  {actions}
                </div>
              </>
            )}
          </header>
          <SignalStrip
            signal={signal}
            shown={strip.shown}
            where="head"
            onLeft={strip.left}
            raised={!top || !!top.quiet}
          />
          <main ref={main} className="shell-door__main" tabIndex={-1}>
            {children}
          </main>
          {footer && <footer className="shell-door__foot">{footer}</footer>}
          <aside
            ref={setAside}
            className="shell-door__side"
            aria-label="Details"
          />
          <p role="status" className="sr-only">
            {said}
          </p>
        </div>
      </StageContext>
    </PaneContext>
  );
}
