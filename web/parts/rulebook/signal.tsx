import { useEffect, useId, useRef, useState } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import {
  momentOf,
  playOf,
  SIGNALS,
  type SignalName,
  signalName,
  viewOf,
} from "./signals";

/** The empty sweater making one signal. It stands still; `once` plays it when it comes into view, and a new `turn` plays it again. */
export function RefSignal({
  name,
  once,
  turn = 0,
  decorative,
}: {
  name: SignalName;
  once?: boolean;
  turn?: number;
  decorative?: boolean;
}) {
  const id = `signal-${useId().replace(/[^a-z0-9]/gi, "")}`;
  const svg = useRef<SVGSVGElement>(null);
  const [seen, setSeen] = useState<SignalName>();
  const still = momentOf(name, id);

  useEffect(() => {
    const node = svg.current;
    if (!node || !once) return;
    let wait = 0;
    const eyes = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        eyes.disconnect();
        wait = window.setTimeout(() => setSeen(name), 500);
      },
      { threshold: 0.6 },
    );
    eyes.observe(node);
    return () => {
      eyes.disconnect();
      window.clearTimeout(wait);
    };
  }, [name, once]);

  useEffect(() => {
    const node = svg.current;
    if (!node || (!turn && seen !== name)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const at = playOf(name, id);
    let start: number | undefined;
    let frame = requestAnimationFrame(function run(now) {
      start ??= now;
      const next = at(now - start);
      node.innerHTML = next ?? momentOf(name, id);
      if (next !== null) frame = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(frame);
      node.innerHTML = momentOf(name, id);
    };
  }, [name, id, turn, seen]);

  return (
    <svg
      ref={svg}
      className="parts-signals"
      viewBox={viewOf(name)}
      preserveAspectRatio="xMidYMid meet"
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": SIGNALS[name].say })}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: drawn from the constants in signals.ts, never from a rule's text.
      dangerouslySetInnerHTML={{ __html: still }}
    />
  );
}

/** A rule's signals on its page: the large figure, or a small one beside a play. A press plays it again. */
export function RuleSignals({
  names,
  small,
}: {
  names: SignalName[];
  small?: boolean;
}) {
  const [chosen, setChosen] = useState(0);
  const [turn, setTurn] = useState(0);
  const name = names[chosen] ?? names[0];
  if (!name) return null;
  const choose = names.length > 1 && (
    <Slab
      className="parts-signals__cases"
      label="Signal"
      buttons
      options={names.map((one, index) => ({
        value: String(index),
        label: signalName(one),
      }))}
      value={String(chosen)}
      onChange={(next) => {
        setChosen(Number(next));
        setTurn((was) => was + 1);
      }}
    />
  );
  const press = () => setTurn((was) => was + 1);
  if (small)
    return (
      <div className="parts-signals__beside">
        <button type="button" onClick={press}>
          <RefSignal name={name} turn={turn} />
          <b>{signalName(name)}</b>
        </button>
        {choose}
      </div>
    );
  return (
    <>
      <button type="button" className="parts-signals__ice" onClick={press}>
        <RefSignal name={name} turn={turn} once />
      </button>
      {choose}
    </>
  );
}
