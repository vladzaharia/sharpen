import { expect } from "vitest";

/** Where the page that answers a posted form moves on to, as a path when it stays on Auth. Empty when it goes nowhere. */
export function moveOf(response: Response) {
  const to = /^0;url=(.+)$/.exec(response.headers.get("Refresh") ?? "")?.[1];
  if (!to) return "";
  const url = new URL(to);
  return url.origin === "https://auth.sharpen.here"
    ? url.pathname + url.search
    : url.href;
}

/** A posted form that leads off its host: a page, not a redirect, and never stored. */
export function expectMoved(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Location")).toBeNull();
  expect(response.headers.get("Content-Type")).toContain("text/html");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Content-Security-Policy")).toContain(
    "form-action 'self'",
  );
  const to = moveOf(response);
  expect(to).not.toBe("");
  return to;
}
