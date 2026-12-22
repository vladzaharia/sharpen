import { ArrowLeft, Check, ChevronsUpDown, CircleAlert } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { move } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";

/** The club or the team, sewn on. With a choice it is a box that opens it. */
export function Patch({
  sign,
  name,
  label,
  onOpen,
}: {
  sign: ReactElement;
  name: string;
  label?: string;
  onOpen?: () => void;
}) {
  const inside = (
    <>
      <span className="shell-account__patch-sign" aria-hidden>
        {sign}
      </span>
      <b>{name}</b>
    </>
  );
  if (!onOpen) return <p className="shell-account__patch">{inside}</p>;
  return (
    <button
      type="button"
      className="shell-account__patch"
      aria-label={label}
      onClick={onOpen}
    >
      {inside}
      <ChevronsUpDown size={17} strokeWidth={2.6} aria-hidden />
    </button>
  );
}

export function StripeFace({
  sign,
  name,
  fact,
  on,
}: {
  sign: ReactElement;
  name: string;
  fact?: ReactNode;
  on?: boolean;
}) {
  return (
    <span className="shell-account__line">
      <span className="shell-account__tab" aria-hidden>
        {sign}
      </span>
      <span className="shell-account__line-name">{name}</span>
      {fact && <em>{fact}</em>}
      {on !== undefined && (
        <Check
          className="shell-account__check"
          size={22}
          strokeWidth={3.4}
          aria-hidden
        />
      )}
    </span>
  );
}

/** One of a few to choose from, as wide as the account. */
export function Stripe({
  paint,
  on,
  onPress,
  ...face
}: {
  paint: Paint;
  on: boolean;
  onPress: () => void;
  sign: ReactElement;
  name: string;
  fact?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="shell-account__stripe"
      aria-pressed={on}
      onClick={onPress}
      {...paintProps(paint)}
    >
      <StripeFace {...face} on={on} />
    </button>
  );
}

/** The shape of a stripe while its team is on the way. */
export const GhostStripes = () => (
  <div className="shell-account__stripes" role="status" aria-label="Loading">
    {[0, 1].map((key) => (
      <div className="shell-account__stripe" key={key} data-ghost>
        <span className="shell-account__line">
          <span className="shell-account__tab" />
          <span className="shell-account__ghost" />
        </span>
      </div>
    ))}
  </div>
);

export function Doors({ children }: { children: ReactNode }) {
  return (
    <nav className="shell-account__doors" aria-label="Go to">
      {children}
    </nav>
  );
}

/** One level further in, with its own way back. */
export function Tray({
  title,
  from,
  onBack,
  action,
  children,
}: {
  title: string;
  /** Where the arrow leads. */
  from: string;
  onBack: () => void;
  /** Stands at the end of the title. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const tray = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!tray.current) return;
    move(
      tray.current,
      { transform: "translateX(0)", opacity: 1 },
      { from: { transform: "translateX(28%)", opacity: 0 }, ms: 360 },
    );
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="shell-account__tray" ref={tray} aria-label={title}>
      <header className="shell-account__tray-head">
        <button type="button" aria-label={`Back to ${from}`} onClick={onBack}>
          <ArrowLeft size={24} strokeWidth={2.6} aria-hidden />
        </button>
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/** What could not be read, over what still works. */
export const Lost = ({
  what,
  onRetry,
}: {
  what: string;
  onRetry: () => void;
}) => (
  <div className="shell-account__lost" role="alert">
    <span>
      <CircleAlert size={18} aria-hidden />
      {what}
    </span>
    <button type="button" onClick={onRetry}>
      Try again
    </button>
  </div>
);
