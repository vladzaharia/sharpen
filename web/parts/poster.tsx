import { type CSSProperties, useState } from "react";
import { Poster } from "../../packages/ui/src";
import type { States } from "./main";
import "./pages.css";

/** The edge of the measure, so that a line that falls short or runs over is seen. */
const Measure = ({
  children,
  wide,
}: {
  children: React.ReactNode;
  wide?: string;
}) => (
  <div
    className="parts-pages__measure"
    style={{ "--wide": wide ?? "100%" } as CSSProperties}
  >
    {children}
  </div>
);
const one = (line: string) => () => (
  <Measure>
    <Poster lines={[line]} />
  </Measure>
);

function Changing() {
  const words = ["Leave", "In 2 h 45 min", "W", "8:30", "Waiting for Goldberg"];
  const [index, setIndex] = useState(0);
  return (
    <Measure>
      <Poster lines={[words[index % words.length] ?? ""]} />
      <button
        type="button"
        className="button"
        onClick={() => setIndex(index + 1)}
      >
        Other words
      </button>
    </Measure>
  );
}

export const states: States = {
  "One letter": one("W"),
  "A time": one("8:30"),
  "Long words": one("Weather delay"),
  Tails: one("No goalie by eight"),
  "Kerned letters": one("AVATAR To Ty"),
  "Two lines": () => (
    <Measure>
      <Poster lines={["Can you", "sub?"]} />
    </Measure>
  ),
  "Two lines with a tail": () => (
    <Measure>
      <Poster lines={["Beer is", "on you"]} />
      <Poster lines={["Any jersey", "will do"]} />
    </Measure>
  ),
  "Far too long": one("Weather delay until the league answers the captain"),
  "One endless word": one("Donaudampfschifffahrtsgesellschaft"),
  "Letters the face lacks": one("Łódź Žiža ß"),
  "Words above and beside": () => (
    <Measure>
      <Poster
        lede={
          <>
            <span>Hollander asks</span>
            <small>Answer by Fri 8:00 PM</small>
          </>
        }
        lines={["Can you", "sub?"]}
        aside="Sun 20"
      />
    </Measure>
  ),
  "No room beside": () => (
    <Measure>
      <Poster lines={["Can you sub?"]} aside="Sun 20" />
    </Measure>
  ),
  "Capped, and half as wide": () => (
    <Measure>
      <Poster lines={["8:30"]} cap={0.1} />
      <Poster lines={["Weather delay"]} width={0.5} />
    </Measure>
  ),
  "In a narrow place": () => (
    <Measure wide="7.5rem">
      <Poster lines={["Weather delay"]} />
    </Measure>
  ),
  Changing,
};
