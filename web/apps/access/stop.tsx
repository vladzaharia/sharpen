import {
  ChevronRight,
  Flag,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  ScanLine,
  Server as ServerIcon,
  Trash2,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Crest, Poster } from "../../../packages/ui/src";
import { ACCESS_ERRORS, REPORT_LABEL } from "../../../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../../../src/core/app-head";
import { DISCORD_PATH } from "../../../src/core/discord-mark";
import paths from "../../../src/core/mark-paths.json";
import { ApiError, appHref, embedded, type Server } from "../../client";
import { ThemeButton } from "../../shell/account/theme-button";
import { FrameContext } from "../../shell/frame";
import { Styles } from "../../shell/styles";
import { useProductTheme } from "../../theme";
import { Button, useRecoveryFocus } from "../../ui";
import { ExternalLink } from "../../workspace";
import { forgetForDeletion } from "../device/privacy";
import styles from "./stop.css?url";

const SUPPORT = "support@sharpen.here";
const DISCORD_BLUE = { "--patch-cloth": "#5865f2" } as CSSProperties;
const DISCORD = DISCORD_PATH;

const SIGNS = { lock: Lock, server: ServerIcon, scan: ScanLine, code: QrCode };

type Patch = "discord" | "sharpen" | { server?: Server };

/** What is sewn on the back: two patches and how far the seam between them
 * holds (torn without a number), one sign, or our lock, loose or gone. */
export type StopArt =
  | { seam: [Patch, Patch]; sewn?: number }
  | { sign: keyof typeof SIGNS }
  | { mark: "loose" | "bare" };

function Mark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {paths.auth.map(({ d, accent }) => (
        <path
          key={d}
          className={accent ? "access-stop__shackle" : undefined}
          d={d}
          fill="currentColor"
          fillRule="evenodd"
        />
      ))}
    </svg>
  );
}

function PatchFace({ what }: { what: Patch }) {
  if (what === "discord")
    return (
      <span className="access-stop__patch" style={DISCORD_BLUE}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path fill="currentColor" d={DISCORD} />
        </svg>
      </span>
    );
  if (what === "sharpen")
    return (
      <span className="access-stop__patch">
        <Mark />
      </span>
    );
  return (
    <span className="access-stop__patch">
      {what.server ? (
        <Crest
          team={{ name: what.server.name, logoUrl: what.server.icon }}
          size={64}
          decorative
        />
      ) : (
        <ServerIcon aria-hidden />
      )}
    </span>
  );
}

const SQUARE = "M18 0H146V128L128 146H0V18Z";

function Back({ art }: { art: Exclude<StopArt, { seam: unknown }> }) {
  const mark = "mark" in art;
  const cuts = mark ? paths.auth.map(({ d }) => d) : [SQUARE];
  const Sign = "sign" in art ? SIGNS[art.sign] : undefined;
  const layer = (name: string) =>
    cuts.map((d) => <path key={d} className={`access-stop__${name}`} d={d} />);
  return (
    <svg
      className="access-stop__back"
      viewBox="0 42 166 166"
      data-how={mark ? art.mark : undefined}
      data-mark={mark || undefined}
      aria-hidden="true"
    >
      <g
        transform={mark ? "translate(10 52) scale(9.125)" : "translate(10 52)"}
        fillRule="evenodd"
      >
        {layer("holes")}
        {!(mark && art.mark === "bare") && (
          <g className="access-stop__face">
            {layer("rim")}
            {layer("num")}
            {layer("thread")}
            {Sign && (
              <Sign
                className="access-stop__sign"
                x={28.6}
                y={28.6}
                width={88.8}
                height={88.8}
              />
            )}
          </g>
        )}
      </g>
    </svg>
  );
}

const THREAD = { d: "M0 10H200", vectorEffect: "non-scaling-stroke" } as const;

function Seam({ art }: { art: Extract<StopArt, { seam: unknown }> }) {
  const [from, to] = art.seam;
  return (
    <div
      className="access-stop__seam"
      data-torn={art.sewn === undefined || undefined}
      style={{ "--sewn": art.sewn ?? 0.4 } as CSSProperties}
      aria-hidden="true"
    >
      <PatchFace what={from} />
      <svg viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true">
        <path className="access-stop__pricks" {...THREAD} />
        <path className="access-stop__stitch" {...THREAD} />
      </svg>
      <PatchFace what={to} />
    </div>
  );
}

/** The sweater the words stand on. */
function Cloth() {
  const mesh = useId();
  return (
    <div className="access-stop__cloth" aria-hidden="true">
      <svg className="access-stop__mesh" aria-hidden="true">
        <pattern id={mesh} width="9" height="9" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.25" />
          <circle cx="6.5" cy="6.5" r="1.25" />
        </pattern>
        <rect width="100%" height="100%" fill={`url(#${mesh})`} />
      </svg>
      <svg
        className="access-stop__folds"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d="M0 52C13 61 21 80 18 100H0ZM100 40C86 54 79 76 84 100H100Z" />
      </svg>
      <svg
        className="access-stop__shoulders"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          className="access-stop__yoke"
          d="M-2 -400H102V71.4L100 72Q50 116 0 72L-2 71.4Z"
        />
        <path
          className="access-stop__pipe"
          d="M0 72Q50 116 100 72"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <svg
        className="access-stop__collar"
        viewBox="0 0 150 46"
        aria-hidden="true"
      >
        <path className="access-stop__hole" d="M10 0H140L130 21Q75 32 20 21Z" />
        <path className="access-stop__tag" d="M63 6H87V22H63Z" />
        <path
          className="access-stop__rib"
          d="M0 0H13L24 17Q75 28 126 17L137 0H150L136 31Q75 46 14 31Z"
        />
        <path
          className="access-stop__ribs"
          d="M9 14 24 9M17 27 29 16M31 33 38 21M47 36 51 23M65 39 66 25M85 39 84 25M103 36 99 23M119 33 112 21M133 27 121 16M141 14 126 9"
        />
      </svg>
    </div>
  );
}

function FootLink(props: { href: string; children: string }) {
  return embedded ? <ExternalLink {...props} /> : <a {...props} />;
}

/** Every way out of an error page that is not its one button. */
export function StopWays({
  account,
}: {
  account: { pending: boolean; signOut: () => void };
}) {
  // In the app's frame these stand where they always do: the menu and the account.
  const framed = useContext(FrameContext) !== null;
  if (framed) return null;
  return (
    <>
      <a href={appHref(REPORT_ABUSE)} aria-label={REPORT_LABEL}>
        Report
      </a>
      <button
        type="button"
        onClick={account.signOut}
        disabled={account.pending}
      >
        Sign out
      </button>
      <a href={appHref(DELETE_ACCOUNT)} onClick={forgetForDeletion}>
        Delete account
      </a>
      <FootLink href={appHref("/docs")}>Guides</FootLink>
      <FootLink href={appHref("/terms")}>Terms</FootLink>
      <FootLink href={appHref("/privacy")}>Privacy</FootLink>
      <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>
    </>
  );
}

/** A word that stays on one line. */
const HYPHENED = /(\p{L}+-\p{L}+)/u;
const MINUTE = 60_000;
/** What stays free over and under the ways out. */
const PANEL_HEAD = 72;
const PANEL_FOOT = 24;

/** Asked too often: the next try stays shut until it can be answered. */
export function useWait(error?: Error) {
  const limited =
    !!error &&
    (error.message === ACCESS_ERRORS.limited ||
      (error instanceof ApiError && error.status === 429));
  const [woken, setWoken] = useState<Error>();
  useEffect(() => {
    if (!limited) return;
    const wait =
      (error instanceof ApiError ? error.retryAfter : undefined) ?? MINUTE;
    const timer = setTimeout(() => setWoken(error), wait);
    return () => clearTimeout(timer);
  }, [error, limited]);
  return { limited, waiting: limited && woken !== error };
}

export function TryAgain({
  onClick,
  quiet,
  waiting,
}: {
  onClick: () => void;
  quiet?: boolean;
  waiting?: boolean;
}) {
  return (
    <Button
      variant={quiet ? "secondary" : "primary"}
      onClick={onClick}
      disabled={waiting}
    >
      <RefreshCw aria-hidden /> Try again
    </Button>
  );
}

/** Two quiet ways side by side; one alone has the whole line. */
export function Beside({ children }: { children: ReactNode }) {
  return <div className="access-stop__beside">{children}</div>;
}

export type StopProps = {
  /** One or two short lines. */
  title: string[];
  /** The server it is about. */
  lede?: string;
  art: StopArt;
  message?: string;
  /** The message says what went wrong, so it is read out at once. */
  alert?: boolean;
  /** The words change by themselves and are read out as they do. */
  live?: boolean;
  servers?: Server[];
  onServer?: (id: string) => void;
  account?: { pending: boolean; signOut: () => void };
  children?: ReactNode;
};

/** Beside the sweater the ways out carry on from the title's first line, along
 * the same slope, and never lower than their last row fits. */
function useLineUp() {
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = main.current;
    const stage = root?.querySelector<HTMLElement>(".access-stop__stage");
    const line = stage?.querySelector<HTMLElement>("h1 span");
    const panel = root?.querySelector<HTMLElement>(".access-stop__panel");
    if (!root || !stage || !line || !panel) return;
    const measure = () => {
      const slope = Number.parseFloat(
        getComputedStyle(root).getPropertyValue("--tan"),
      );
      const plane = stage.firstElementChild;
      let middle = line.offsetHeight / 2;
      let at: HTMLElement | null = line;
      while (at && at !== plane && stage.contains(at)) {
        middle += at.offsetTop;
        at = at.offsetParent as HTMLElement | null;
      }
      const rows = [...panel.children] as HTMLElement[];
      const first = rows[0];
      const last = rows.at(-1);
      const tall =
        first && last
          ? last.offsetTop + last.offsetHeight - first.offsetTop
          : 0;
      const low = panel.offsetHeight - tall - PANEL_FOOT;
      const y = middle - (stage.offsetWidth + 24) * slope - 30;
      root.style.setProperty(
        "--line-up",
        `${Math.max(PANEL_HEAD, Math.round(Math.min(y, low)))}px`,
      );
    };
    measure();
    // The line moves the panel's rows, which an observer may not do in its own turn.
    let frame = 0;
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const box of [stage, line, panel, ...panel.children])
      watch.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  });
  return main;
}

/** The one page for somebody who cannot go on: what is wrong on the sweater,
 * and every way out beside it. */
export function Stop({
  title,
  lede,
  art,
  message,
  alert,
  live,
  servers = [],
  onServer,
  account,
  children,
}: StopProps) {
  const actions = useRecoveryFocus();
  const main = useLineUp();
  const theme = useProductTheme("auth", null);
  // The page this one stands in for may have named the tab after something private.
  const heading = title.join(" ");
  useLayoutEffect(() => {
    if (heading) document.title = `${heading} · Sharpen`;
  }, [heading]);
  return (
    <div className="access-stop" data-volume="loud" data-night="">
      <Styles href={styles} />
      <header className="access-stop__head">
        <span className="access-stop__name">
          <Mark /> Sharpen
        </span>
        <ThemeButton theme={theme} />
      </header>
      <main id="main" ref={main} className="access-stop__main">
        <div className="access-stop__stage">
          <div className="access-stop__plane">
            <Cloth />
            <div
              className="access-stop__poster"
              data-seam={"seam" in art || undefined}
            >
              {"seam" in art ? (
                <Seam art={art} />
              ) : (
                <div className="access-stop__emblem">
                  <Back art={art} />
                </div>
              )}
              {lede && <p className="access-stop__lede">{lede}</p>}
              <div role={live ? "status" : undefined}>
                <Poster as="h1" lines={title} cap={0.24} />
              </div>
            </div>
          </div>
        </div>
        <div className="access-stop__panel" ref={actions}>
          {message && (
            <p className="access-stop__why" role={alert ? "alert" : undefined}>
              {message
                .split(HYPHENED)
                .map((part, index) =>
                  index % 2 ? <span key={part}>{part}</span> : part,
                )}
            </p>
          )}
          {servers.length > 0 && onServer && (
            <ul className="access-stop__servers">
              {servers.map((server) => (
                <li key={server.id}>
                  <button type="button" onClick={() => onServer(server.id)}>
                    <Crest
                      team={{ name: server.name, logoUrl: server.icon }}
                      size={28}
                      decorative
                    />
                    <span>{server.name}</span>
                    <ChevronRight aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {children}
          {account && (
            <div className="access-stop__account">
              <a href={appHref(REPORT_ABUSE)} aria-label={REPORT_LABEL}>
                <Flag aria-hidden /> Report
              </a>
              <button
                type="button"
                onClick={account.signOut}
                disabled={account.pending}
              >
                <LogOut aria-hidden /> Sign out
              </button>
              <a href={appHref(DELETE_ACCOUNT)} onClick={forgetForDeletion}>
                <Trash2 aria-hidden /> Delete account
              </a>
            </div>
          )}
        </div>
      </main>
      <footer className="access-stop__foot">
        <nav aria-label="Sharpen">
          <FootLink href={appHref("/docs")}>Guides</FootLink>
          <FootLink href={appHref("/terms")}>Terms</FootLink>
          <FootLink href={appHref("/privacy")}>Privacy</FootLink>
          <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>
        </nav>
      </footer>
    </div>
  );
}
