import { MARKER_COOKIE, MARKER_LENGTH } from "../../src/core/marker";

const VALUE = new RegExp(`^[A-Za-z0-9_-]{${MARKER_LENGTH}}$`);

/** The session marker in a cookie string: one whole value, or none. */
export function markerIn(cookies: string): string | undefined {
  const values = cookies
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${MARKER_COOKIE}=`))
    .map((part) => part.slice(MARKER_COOKIE.length + 1));
  const [value] = values;
  return values.length === 1 && value && VALUE.test(value) ? value : undefined;
}

export function currentMarker() {
  try {
    return typeof document === "undefined"
      ? undefined
      : markerIn(document.cookie);
  } catch {
    // A browser that keeps cookies from the page: no session is known here.
    return undefined;
  }
}

let restored: string | undefined;
/** Remembers the session whose saved answers this page first showed. */
export function restoredUnder(marker: string) {
  restored ??= marker;
}
/** Whether the page still belongs to the session its saved answers came from. */
export const sameSession = () =>
  restored !== undefined && restored === currentMarker();
