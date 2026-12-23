import { useLayoutEffect, useRef } from "react";
import {
  type RinkGuideId,
  rinkGuide,
} from "../../src/core/rink-guides";
import { useArrival } from "../shell/place";
import { AllRinks } from "./all";
import { Guide } from "./guide";
import { type GuideNavigation, publicSheet } from "./navigation";
import type { Reader } from "./reader";

/** The guides inside an app: all rinks, or one of them. */
export function RinkPages({
  id,
  pad,
  navigation,
  browse,
  hrefOf,
  reader,
}: {
  id?: RinkGuideId;
  pad?: string;
  navigation: GuideNavigation;
  browse: (id?: RinkGuideId) => void;
  /** Where a row leads when it is opened in another window. */
  hrefOf?: (id: RinkGuideId) => string;
  reader?: Reader;
}) {
  const guide = id && rinkGuide(id);
  const sheet = guide && publicSheet(guide, pad ?? null);
  const at = id ? `${id}:${sheet ?? ""}` : "all";
  const root = useArrival(`rinks ${at}`, guide ? guide.name : "Rink guides");
  const shown = useRef(at);
  // One guide after another starts at its top, whoever scrolls: the window or the page.
  useLayoutEffect(() => {
    if (shown.current === at) return;
    shown.current = at;
    document.documentElement.scrollTop = 0;
    const main = (root.current as HTMLElement | null)?.closest("main");
    if (main) main.scrollTop = 0;
  }, [at, root]);
  return (
    <div className="rinks-inside" ref={root}>
      {id && guide ? (
        <Guide
          key={at}
          guide={guide}
          initialSheet={sheet}
          browse={browse}
          navigation={navigation}
          game={reader?.gameAt(id, sheet)}
          own={reader?.own(id)}
        />
      ) : (
        <AllRinks reader={reader} hrefOf={hrefOf} onOpen={browse} />
      )}
    </div>
  );
}
