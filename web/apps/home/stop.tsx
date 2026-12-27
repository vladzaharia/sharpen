import { LogOut, RefreshCw } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { Button } from "../../../packages/ui/src";
import { ACCESS_ERRORS } from "../../../src/copy";
import { APP_DEFAULT_ACCENTS } from "../../../src/core/app-names";
import { ApiError } from "../../client";
import { useSignOut } from "../../workspace";
import type { Stop } from "../player/me-unread";
import { Cloth } from "./cloth";

/** The biggest words that fit: as wide as the page, never taller than their share of the screen. */
export function Poster({
  as: Heading = "h1",
  lines,
  cap,
}: {
  as?: "h1" | "h2";
  lines: [string, string];
  cap: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const big = heading.current;
    const box = big?.parentElement;
    if (!big || !box) return;
    const size = () => {
      const pad = getComputedStyle(box);
      const room =
        box.clientWidth -
        Number.parseFloat(pad.paddingLeft) -
        Number.parseFloat(pad.paddingRight);
      big.style.fontSize = "100px";
      const widest = Math.max(
        ...[...big.children].map((line) => (line as HTMLElement).offsetWidth),
      );
      // At a desk the collar rises to the right: a long line stays under it. On a turned phone
      // the button has to stand in the same view.
      const share =
        innerHeight <= 480 && innerWidth > innerHeight
          ? 0.24
          : (innerWidth >= 1100 ? Math.min(cap, 0.235) : cap) *
            (innerWidth >= 768 ? 1.3 : 1);
      const tallest = (innerHeight * share) / (0.8 * lines.length);
      big.style.fontSize = `${Math.floor(Math.min((room / widest) * 100, tallest) * 10) / 10}px`;
    };
    size();
    void document.fonts?.ready.then(size);
    addEventListener("resize", size);
    return () => removeEventListener("resize", size);
  }, [lines, cap]);
  return (
    <Heading ref={heading} className="home-apps__big" tabIndex={-1}>
      {/* One heading in two lines: the space between them is for those who hear it. */}
      <span>{lines[0]} </span>
      <span>{lines[1]}</span>
    </Heading>
  );
}

const STITCHED = ["player", "gameday", "sharpening", "dashboard"] as const;

/** Where four apps would run round the sweater: only their stitching. `bare` is the page that has
 * none, where it lies low under the words; while it loads it stands where the apps will. */
export function Stitching({ bare }: { bare?: boolean }) {
  return (
    <div
      className="home-apps__hem"
      data-stitched=""
      data-bare={bare ? "" : undefined}
      aria-hidden="true"
    >
      {STITCHED.map((app) => (
        <span
          key={app}
          className="home-apps__stripe"
          style={{ "--own": APP_DEFAULT_ACCENTS[app] } as CSSProperties}
        />
      ))}
    </div>
  );
}

export const Sign = ({ children }: { children: ReactNode }) => (
  <span aria-hidden="true">{children}</span>
);

/** My profile without its person, in the form Home has for the same: the words, and what to do. */
export function ProfileStop({
  lost,
  error,
  said,
  busy,
  again,
  onShow,
}: Stop & { onShow(shown: boolean): void }) {
  const account = useSignOut();
  // The page changes its frame with it, before it is seen.
  useLayoutEffect(() => {
    onShow(true);
    return () => onShow(false);
  }, [onShow]);
  // A check that could not be made is no refusal.
  const refused =
    !lost &&
    error instanceof ApiError &&
    error.status === 403 &&
    error.message !== ACCESS_ERRORS.membership;
  const why = lost ? undefined : said;
  return (
    <div className="home-apps__page" data-busy={busy || undefined}>
      <div className="home-apps__plane">
        <Cloth />
        <div className="home-apps__says" role="alert">
          <Poster
            as="h2"
            lines={
              lost
                ? ["No", "signal"]
                : refused
                  ? ["Access", "required"]
                  : ["Couldn’t load", "your profile"]
            }
            cap={lost ? 0.23 : 0.27}
          />
        </div>
        <Stitching bare />
      </div>
      <div className="home-apps__foot" data-why={why ? "" : undefined}>
        {why && (
          <p className="home-apps__why" role="alert">
            {why}
          </p>
        )}
        <Button
          variant="primary"
          size="big"
          wide
          disabled={busy || account.pending}
          onClick={again}
        >
          <RefreshCw aria-hidden />
          Try again
        </Button>
        {refused && (
          <div className="home-apps__acts">
            <button
              type="button"
              disabled={account.pending}
              onClick={() => void account.signOut()}
            >
              <Sign>
                <LogOut />
              </Sign>
              Sign out
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
