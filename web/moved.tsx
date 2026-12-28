import { type NavigateOptions, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

/** An old address goes on to where its page is now, once. The router's `Navigate` goes again
 * whenever it is drawn with fresh props. */
export function Moved(to: NavigateOptions) {
  const navigate = useNavigate();
  const first = useRef(to);
  useEffect(() => {
    void navigate({ ...first.current, replace: true });
  }, [navigate]);
  return null;
}
