import { useEffect, useRef } from "react";
import { move, useMotion } from "../../../../packages/ui/src";

/** The finished sheet from above: half a rink from edge to edge, and the resurfacer on its last
 * pass. It drives once and parks. */
export function Floor() {
  const wet = useRef<HTMLDivElement>(null);
  const machine = useRef<SVGSVGElement>(null);
  const { still } = useMotion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: it drives once, when the sheet comes up
  useEffect(() => {
    const floor = wet.current?.parentElement;
    if (still || !floor || !wet.current || !machine.current) return;
    const way = -floor.offsetWidth;
    const runs = [
      move(
        wet.current,
        { clipPath: "inset(0 0% 0 0)" },
        { from: { clipPath: "inset(0 100% 0 0)" }, ms: 880 },
      ),
      move(
        machine.current,
        { translate: "0px 0px" },
        { from: { translate: `${way}px 0px` }, ms: 880 },
      ),
    ];
    return () => {
      for (const run of runs) run.stop();
    };
  }, []);
  return (
    <div className="stride-next__floor" aria-hidden="true">
      <div ref={wet} />
      <svg
        aria-hidden="true"
        viewBox="0 0 390 230"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <path data-line="blue" d="M64 0V230" />
        <circle data-line="red" cx="222" cy="122" r="74" />
        <circle data-dot cx="222" cy="122" r="7" />
        <path
          data-line="red"
          d="M206 92v18h-18M238 92v18h18M206 152v-18h-18M238 152v-18h18M214 48V34M230 48V34M214 196v14M230 196v14M362 0V230"
        />
      </svg>
      <svg ref={machine} aria-hidden="true" data-machine viewBox="0 0 150 92">
        <path
          data-part="dark"
          d="M10 4h26v14H10zM10 74h26v14H10zM100 4h28v14h-28zM100 74h28v14h-28zM12 40h12v12H12z"
        />
        <path data-part="blade" d="M0 0h12v92H0z" />
        <rect data-part="body" x="20" y="10" width="122" height="72" rx="8" />
        <path
          data-part="snow"
          d="M76 16h52a8 8 0 0 1 8 8v44a8 8 0 0 1-8 8H76z"
        />
        <rect data-part="dark" x="24" y="16" width="48" height="60" rx="5" />
        <rect data-part="driver" x="32" y="30" width="24" height="32" rx="10" />
      </svg>
    </div>
  );
}
