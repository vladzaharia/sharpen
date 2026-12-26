import {
  type ReactNode,
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { Entry } from "../../src/shell/directory";
import { type Frame, FrameContext, PaneContext } from "../shell/frame";
import { Styles } from "../shell/styles";
import styles from "./alone.css?url";

/** There are no places here to go to. */
const nowhere: Entry = {
  id: "rinks",
  group: "ice",
  sign: "icon:Map",
  name: "Rink guides",
  to: "/rinks",
};
const roomy = "(min-width: 68.75em)";
const watch = (tell: () => void) => {
  const media = matchMedia(roomy);
  media.addEventListener("change", tell);
  return () => media.removeEventListener("change", tell);
};

/** A guide where there is no shell around it: for a guest.
 * It has the same pane beside it, and what opens finds the same place. */
export function Alone({
  bar,
  children,
}: {
  bar: ReactNode;
  children: ReactNode;
}) {
  const [pane, setPane] = useState<HTMLElement | null>(null);
  // Never forgotten: a panel waiting for its stylesheet hides this page, which
  // detaches the ref. Clearing here would unmount the panel and loop forever.
  const keep = useCallback((node: HTMLElement | null) => {
    if (node) setPane(node);
  }, []);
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
      views: null,
      quiet: null,
      openEverything() {},
    }),
    [pane, wide],
  );
  return (
    <FrameContext value={frame}>
      <PaneContext value={frame}>
        <Styles href={styles} />
        <div className="rinks-alone" data-volume="loud">
          <a className="rinks-alone__skip" href="#main">
            Skip to content
          </a>
          <header className="rinks-alone__bar" data-paint="black">
            {bar}
          </header>
          <main className="rinks-alone__main" id="main" tabIndex={-1}>
            {children}
          </main>
          {wide && <div className="rinks-alone__pane" ref={keep} />}
        </div>
      </PaneContext>
    </FrameContext>
  );
}
