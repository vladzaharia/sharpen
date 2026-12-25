import { useId, useLayoutEffect, useRef } from "react";
import { COLLAR } from "../../../src/core/collar";
import { SIX_STOPS } from "../../../src/core/six-stops";

/** When the wait under way began. The page before any script, the frame and My apps each draw the
 * cloth, and the light goes on where the last one had it. */
let since: number | undefined;

const lights = (cloth: Element | null) =>
  [...(cloth?.querySelectorAll(".home-cloth__light") ?? [])].flatMap(
    (light) => light.getAnimations?.({ subtree: true }) ?? [],
  );

/** Takes over from the cloth that the document arrived with. Call it before the page is drawn. */
export function adoptCloth(root: Element) {
  const first = lights(root)[0];
  if (first)
    since = Number(first.startTime ?? document.timeline.currentTime ?? 0);
}

/** The back of the sweater. Yoke and body stretch to any shape, the mesh keeps its own. While a page
 * waits light runs along the piping; its last run is finished, never cut short. */
export function Cloth({ waiting = false }: { waiting?: boolean }) {
  const mesh = useId();
  const cloth = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const runs = lights(cloth.current);
    if (waiting) {
      since ??= Number(document.timeline.currentTime ?? 0);
      for (const run of runs) run.startTime = since;
      return;
    }
    since = undefined;
    for (const run of runs) {
      const { progress, currentIteration } =
        run.effect?.getComputedTiming() ?? {};
      if (progress == null) run.cancel();
      else
        run.effect?.updateTiming({ iterations: (currentIteration ?? 0) + 1 });
    }
  }, [waiting]);
  return (
    <div ref={cloth} className="home-cloth" aria-hidden="true">
      <div className="home-cloth__cut">
        <svg className="home-cloth__mesh" aria-hidden="true">
          <defs>
            <linearGradient id="th-six" x2="0" y2="1">
              {SIX_STOPS.map((stop) => (
                <stop key={stop.offset + stop.className} {...stop} />
              ))}
            </linearGradient>
            <linearGradient id="th-across" href="#th-six" x2="1" y2="0" />
          </defs>
          <defs>
            <pattern
              id={mesh}
              width="9"
              height="9"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1.25" />
              <circle cx="6.5" cy="6.5" r="1.25" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${mesh})`} />
        </svg>
        <svg
          className="home-cloth__folds"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 52C13 61 21 80 18 100H0ZM100 40C86 54 79 76 84 100H100Z" />
        </svg>
        <Yoke
          shoulders="M-2 -400H102V71.4L100 72Q50 116 0 72L-2 71.4Z"
          pipe="M0 72Q50 116 100 72"
        />
        <Yoke
          wide
          shoulders="M-2 -400H102V96.4L100 97C82 97 62 86 47 89S16 100 0 71L-2 68Z"
          pipe="M100 97C82 97 62 86 47 89S16 100 0 71"
        />
        <svg className="cloth-collar" viewBox="0 0 150 46" aria-hidden="true">
          <path className="hole" d={COLLAR.hole} />
          <path className="tag" d={COLLAR.tag} />
          <path className="rib" d={COLLAR.rib} />
          <path className="ribs" d={COLLAR.ribs} />
        </svg>
      </div>
    </div>
  );
}

const Yoke = ({
  wide,
  shoulders,
  pipe,
}: {
  wide?: boolean;
  shoulders: string;
  pipe: string;
}) => {
  const line = (
    <path
      className="home-cloth__pipe"
      d={pipe}
      vectorEffect="non-scaling-stroke"
    />
  );
  return (
    <div
      className={
        wide ? "home-cloth__yoke home-cloth__yoke--wide" : "home-cloth__yoke"
      }
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="home-cloth__shoulders" d={shoulders} />
        {line}
      </svg>
      <div className="home-cloth__light">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {line}
        </svg>
      </div>
    </div>
  );
};
