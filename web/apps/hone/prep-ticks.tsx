/** One slanted mark for every time it could have happened. */
export function Ticks({ hits, seen }: { hits: number; seen: number }) {
  // Past ten the words beside them say it; ten marks would say another number.
  if (seen > 10) return null;
  return (
    <span className="hone-prep__ticks" aria-hidden="true">
      {Array.from({ length: seen }, (_, at) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed row
          key={at}
          data-on={at < hits || undefined}
          style={{ "--at": at } as React.CSSProperties}
        />
      ))}
    </span>
  );
}
