import { Ellipsis } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { paintProps } from "../../packages/ui/src/paint";
import { interfaceMarkPath } from "../../src/core/app-names";
import { ProductIcon } from "../product-icon";
import { type Signal, SignalStrip } from "./signal";
import { type Field, type Stage, StageContext } from "./stage";
import { useArrivals, useStrip, useStripRoom } from "./standing";

const NAME = "Sharpen";
const name = (title: string) => {
  document.title = `${title} · ${NAME}`;
};

/** The frame of the pages outside an app: the Sharpen mark, the server under it, up to three
 * actions, the page and its footer. Neither bar nor places. `Place` stands in it as in `Shell`. */
export function Door({
  server,
  actions,
  footer,
  signal,
  children,
}: {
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
  const strip = useStrip(signal.on);
  useStripRoom(root, strip.shown);
  useLayoutEffect(() => {
    const { documentElement: page } = document;
    page.classList.add("shell-door__page");
    return () => page.classList.remove("shell-door__page");
  }, []);
  const arrivals = useArrivals(root, main, () => setSaid(""), setSaid);
  const [stage] = useState<Stage>(() => ({
    name,
    setTop,
    // Nothing stands beside a page here.
    setLit: () => {},
    setQuiet: () => {},
    arrive(title, heading) {
      name(title);
      arrivals.arrive(title, heading);
    },
  }));
  const field = top ? paintProps(top.paint, top.quiet) : {};
  return (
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
          <span
            className="shell-door__mark"
            style={
              { "--mark": `url("${interfaceMarkPath()}")` } as CSSProperties
            }
          >
            <ProductIcon app="launcher" alt="" width="26" height="26" />
          </span>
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
        <p role="status" className="sr-only">
          {said}
        </p>
      </div>
    </StageContext>
  );
}
