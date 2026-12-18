import { useEffect, useState } from "react";

export const tabletMedia = () => window.matchMedia("(min-width: 48rem)");

/** Phone: a sheet. Tablet and up: a modal. */
export function useTabletUp() {
  const [wide, setWide] = useState(() => tabletMedia().matches);
  useEffect(() => {
    const list = tabletMedia();
    const update = () => setWide(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}
