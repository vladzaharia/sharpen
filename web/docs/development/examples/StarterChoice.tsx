import {
  Button,
  ListRow,
  mergeProps,
  RowList,
  Slot,
  VisuallyHidden,
} from "@sharpen/ui";
import { Check } from "lucide-react";
import { useId, useRef, useState } from "react";

const goalies = [
  { name: "Alex Lee", number: "35", side: "Left" },
  { name: "Sam Reed", number: "1", side: "Right" },
  { name: "Jo Kim", number: "29", side: "Left" },
];

export default function StarterChoice() {
  const [starter, choose] = useState("");
  const first = useRef<HTMLButtonElement>(null);
  const last = useRef<HTMLButtonElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <RowList label="Goalies" cells={{ last: true }}>
      {goalies.map(({ name, number, side }, index) => {
        const active = starter === number;
        const jersey = `${id}-${number}`;
        const glove = `${jersey}-side`;
        const action = mergeProps<"button">(
          {
            "aria-pressed": active,
            "aria-describedby": jersey,
            onKeyDown: (event) => {
              if (event.key !== "Home" && event.key !== "End") return;
              if (
                event.altKey ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              const edge = event.key === "Home" ? first : last;
              edge.current?.focus();
            },
          },
          {
            "aria-describedby": glove,
            onKeyDown: (event) => {
              if (event.key === "Escape" && selected.current) {
                event.preventDefault();
                selected.current.focus();
              }
            },
            onClick: (event) => {
              if (active) {
                event.preventDefault();
                choose("");
              }
            },
          },
        );
        return (
          <ListRow
            key={number}
            name={
              <>
                {name}
                {active && (
                  <>
                    {" "}
                    <Check size={16} aria-hidden />
                  </>
                )}
              </>
            }
            meta={
              <>
                <span id={jersey}>#{number}</span> ·{" "}
                <span id={glove}>{side} glove</span>
              </>
            }
            menu={
              <Slot
                ref={active ? selected : undefined}
                onClick={() => choose(number)}
              >
                <Button
                  {...action}
                  variant={active ? "primary" : "secondary"}
                  ref={
                    index === 0
                      ? first
                      : index === goalies.length - 1
                        ? last
                        : undefined
                  }
                >
                  Start<VisuallyHidden> {name}</VisuallyHidden>
                </Button>
              </Slot>
            }
          />
        );
      })}
    </RowList>
  );
}
