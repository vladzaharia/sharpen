import { useState } from "react";

/** Somebody without a number: their picture, or else their initials. The
 * name stands beside it. */
export function Avatar({
  name,
  src,
  size = 30,
}: {
  name: string;
  src?: string | null;
  /** Pixels at the browser's own text size. */
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase())
    .join("");
  const style = {
    inlineSize: `${size / 16}rem`,
    blockSize: `${size / 16}rem`,
    fontSize: `${(size * 0.42) / 16}rem`,
  };
  return src && src !== failed ? (
    <img
      className="ui-avatar avatar"
      src={src}
      alt=""
      width={size}
      height={size}
      style={style}
      loading="lazy"
      onError={() => setFailed(src)}
    />
  ) : (
    <span className="ui-avatar avatar" style={style} aria-hidden="true">
      {initials || "–"}
    </span>
  );
}
