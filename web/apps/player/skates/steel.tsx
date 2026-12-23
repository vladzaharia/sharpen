import { useLayoutEffect, useRef } from "react";
import { edgeLine } from "./blade";
import { BladeStage, type BladeView } from "./blade-stage";

/** The steel at the top of My skates. When only the chosen hollow changes, the ring cuts it. */
export function Blade({
  label,
  blades,
  className = "",
}: {
  label: string;
  /** What the page is at: `is-change`, `is-request` and so on. */
  className?: string;
  blades: BladeView[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<BladeStage>(null);
  const last = useRef<BladeView[]>([]);
  useLayoutEffect(() => {
    if (!box.current) return;
    const made = new BladeStage(box.current);
    stage.current = made;
    last.current = [];
    return () => {
      made.close();
      stage.current = null;
    };
  }, []);
  const key = JSON.stringify(blades);
  useLayoutEffect(() => {
    const next = JSON.parse(key) as BladeView[];
    const [wasOld, wasNew] = last.current;
    const [old, chosen] = next;
    last.current = next;
    if (
      last.current.length === 2 &&
      wasNew &&
      chosen &&
      wasOld?.hollow === old?.hollow &&
      wasNew.hollow !== chosen.hollow
    )
      stage.current?.grind(1, chosen.hollow);
    else stage.current?.show(next);
  }, [key]);
  return (
    <div
      className={`stride-skates__steel ${className}`}
      role="img"
      aria-label={label}
    >
      <div ref={box} className="stride-skates__blades" />
    </div>
  );
}

/** The foot of the blade as a small sign beside a hollow. */
export function EdgeSign({
  hollow,
  className,
}: {
  hollow: string;
  className?: string;
}) {
  const line = edgeLine(hollow);
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      aria-hidden
      className={className ?? "stride-skates-rest__edge-sign"}
    >
      <path className="stride-skates__edge-steel" d={`M0 0V30L${line}V0Z`} />
      <path className="stride-skates__edge-gap" d={`M${line}Z`} />
      <path className="stride-skates__edge-line" d={`M${line}`} />
    </svg>
  );
}
