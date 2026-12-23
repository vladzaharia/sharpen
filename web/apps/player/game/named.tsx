import { positionWords } from "./words";

/** A name on one line, cut if it is long, with the position that is never cut. */
export function Named({ name, code }: { name: string; code?: string | null }) {
  const position = code ? positionWords(code) : undefined;
  return (
    <span className="stride-game-before__named">
      <span>{name}</span>
      {position && (
        <>
          <small aria-hidden="true">{position.short}</small>
          <span className="sr-only">{position.full}</span>
        </>
      )}
    </span>
  );
}
