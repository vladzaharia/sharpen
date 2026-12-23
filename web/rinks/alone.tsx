import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Entry } from "../../src/shell/directory";
import { type Frame, FrameContext } from "../shell/frame";
import { Styles } from "../shell/styles";
import styles from "./alone.css?url";

/** There are no places here to go to. */
const nowhere: Entry = {
  id: "rinks",
  group: "ice",
  sign: "icon:Map",
  name: "All rinks",
  to: "/rinks",
};
const roomy = "(min-width: 68.75em)";
const watch = (tell: () => void) => {
  const media = matchMedia(roomy);
  media.addEventListener("change", tell);
  return () => media.removeEventListener("change", tell);
};

/** A guide where there is no shell around it: for a guest, and over a page of the old frame.
 * It has the same pane beside it, and what opens finds the same place. */
export function Alone({
  bar,
  over,
  children,
}: {
  bar: ReactNode;
  /** It lies over the page it was opened from. */
  over?: boolean;
  children: ReactNode;
}) {
  const [pane, setPane] = useState<HTMLElement | null>(null);
  // Never forgotten: a panel waiting for its stylesheet hides this page, which
  // detaches the ref. Clearing here would unmount the panel and loop forever.
  const keep = useCallback((node: HTMLElement | null) => {
    if (node) setPane(node);
  }, []);
  const root = useRef<HTMLDivElement>(null);
  // What the guide lies over is out of reach until it goes, and then has its focus back.
  useLayoutEffect(() => {
    const own = over ? root.current : null;
    if (!own) return;
    const from = document.activeElement;
    const below = [...(own.parentElement?.children ?? [])].filter(
      (node): node is HTMLElement =>
        node !== own && node instanceof HTMLElement && !node.inert,
    );
    for (const node of below) node.inert = true;
    return () => {
      for (const node of below) node.inert = false;
      if (from instanceof HTMLElement) from.focus({ preventScroll: true });
    };
  }, [over]);
  const wide = useSyncExternalStore(
    watch,
    () => matchMedia(roomy).matches,
    () => false,
  );
  const frame = useMemo<Frame>(
    () => ({
      app: "player",
      level: undefined,
      volume: "loud",
      entries: [],
      answers: [],
      bar: { next: "", main: nowhere },
      here: undefined,
      pane: wide ? pane : null,
      quiet: null,
      openEverything() {},
    }),
    [pane, wide],
  );
  return (
    <FrameContext value={frame}>
      <Styles href={styles} />
      <div
        ref={root}
        className={over ? "rinks-alone rinks-alone--over" : "rinks-alone"}
        data-volume="loud"
      >
        <header className="rinks-alone__bar">{bar}</header>
        <main className="rinks-alone__main" id="main">
          {children}
        </main>
        {wide && <div className="rinks-alone__pane" ref={keep} />}
      </div>
    </FrameContext>
  );
}
