import { type ReactNode, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/** A null destination waits for a callback ref. Omitting it places the
 * content in the document body, inside the existing React tree. */
export function Portal({
  container,
  children,
}: {
  container?: Element | DocumentFragment | null;
  children: ReactNode;
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (container === undefined) setBody(document.body);
  }, [container]);
  const target = container === undefined ? body : container;
  return target ? createPortal(children, target) : null;
}
