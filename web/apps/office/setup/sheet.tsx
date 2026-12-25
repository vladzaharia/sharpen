import type { ReactNode } from "react";

/**
 * A whole sheet of ice with the server's crest at center, for a setup that is
 * done; bare, its lines are only marked out.
 */
export function IceSheet({
  bare,
  children,
}: {
  bare?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="office-setup__sheet" data-bare={bare || undefined}>
      <svg
        className="office-setup__rink"
        viewBox="-1 -1 202 87"
        aria-hidden="true"
      >
        <rect className="ice" width="200" height="85" rx="28" />
        <path className="goal" d="M11 5.75V79.25M189 5.75V79.25" />
        <path className="blue" d="M75 0V85M125 0V85" />
        <path className="red" d="M100 0V85" />
        <circle className="center" cx="100" cy="42.5" r="15" />
        {[31, 169].flatMap((x) =>
          [20.5, 64.5].map((y) => (
            <circle className="goal" key={`${x}-${y}`} cx={x} cy={y} r="15" />
          )),
        )}
        {[80, 120].flatMap((x) =>
          [20.5, 64.5].map((y) => (
            <circle className="spot" key={`${x}-${y}`} cx={x} cy={y} r="1" />
          )),
        )}
        <path
          className="crease"
          d="M11 36.5a6 6 0 0 1 0 12zM189 36.5a6 6 0 0 0 0 12z"
        />
      </svg>
      {children}
    </div>
  );
}
