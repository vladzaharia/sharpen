/** One slanted mark for every time it could have happened. */
export function Ticks({ hits, seen }: { hits: number; seen: number }) {
  const marks = Math.min(seen, 10);
  const lit = seen > 10 ? Math.round((hits / seen) * 10) : hits;
  return (
    <span className="hone-prep__ticks" aria-hidden="true">
      {Array.from({ length: marks }, (_, at) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed row
          key={at}
          data-on={at < lit || undefined}
          style={{ "--at": at } as React.CSSProperties}
        />
      ))}
    </span>
  );
}
