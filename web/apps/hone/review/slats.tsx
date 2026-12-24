import type { CSSProperties } from "react";

/** Past this many the marks keep the share, and the words beside them the number. */
const MOST = 12;
const SHARE = 10;

/** One slanted mark for every play, filled when it went well. */
export function Slats({ hits, seen }: { hits: number; seen: number }) {
  const many = seen > MOST;
  const of = many ? SHARE : seen;
  const good = many ? Math.round((hits / seen) * SHARE) : hits;
  return (
    <span
      className="hone-bench__slats"
      data-many={of > 6 || undefined}
      aria-hidden
    >
      {Array.from({ length: of }, (_, at) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed row
          key={at}
          data-good={at < good || undefined}
          style={{ "--at": at } as CSSProperties}
        />
      ))}
    </span>
  );
}
