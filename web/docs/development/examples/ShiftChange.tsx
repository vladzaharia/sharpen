import { Button, celly, drag, flip, move, outcome } from "@sharpen/ui";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

export default function ShiftChange() {
  const [lines, setLines] = useState([
    "First line",
    "Second line",
    "Third line",
  ]);
  const [over, setOver] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const next = useRef(() => {});
  next.current = () => {
    if (list.current)
      flip(list.current.children, () =>
        flushSync(() =>
          setLines(([first, ...rest]) => (first ? [...rest, first] : rest)),
        ),
      );
  };

  useEffect(() => {
    const element = list.current;
    if (!element) return;
    return drag(element, {
      axis: "x",
      move: (delta) => {
        element.style.translate = `${delta}px 0`;
      },
      end: (delta) => {
        const from = { translate: element.style.translate };
        element.style.translate = "";
        move(element, { translate: "0 0" }, { from, spring: "settle" });
        if (Math.abs(delta) > 80) next.current();
      },
    });
  }, []);

  return (
    <div className="stack">
      <ol ref={list} aria-label="Shifts">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <div className="actions">
        <Button onClick={() => next.current()}>Change lines</Button>
        <Button
          onClick={(event) => celly(event.currentTarget, { kind: "target" })}
        >
          Goal
        </Button>
        <Button
          onClick={async (event) => {
            await outcome(event.currentTarget, { kind: "win" });
            setOver(true);
          }}
        >
          End game
        </Button>
      </div>
      <p role="status">{over ? "Final" : "Third period"}</p>
    </div>
  );
}
