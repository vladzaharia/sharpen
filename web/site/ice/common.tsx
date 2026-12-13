import { interfaceMarkPath, type Product } from "../../../src/core/app-names";
import { publicUrl } from "../../../src/hosts";

// The Worker resolves anchor destinations after choosing the request host.
// Hydrated links calculate the same href for browser-side reconciliation.
export function linkTo(path: string) {
  return typeof window === "undefined" || path.startsWith("#")
    ? path
    : publicUrl(path, window.location.origin);
}

export const mark = (app: Product = "launcher") =>
  interfaceMarkPath(app, "snow");

export function Emoji({ id, size = 22 }: { id: string; size?: number }) {
  return (
    <svg
      className="emote"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <use href={`#e-${id}`} width="64" height="64" />
    </svg>
  );
}
