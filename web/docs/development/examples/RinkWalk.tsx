import { Button, GuidedTour, type TourStep } from "@sharpen/ui";
import { useRef, useState } from "react";

export default function RinkWalk() {
  const open = useRef<HTMLButtonElement>(null);
  const entrance = useRef<HTMLElement>(null);
  const bench = useRef<HTMLElement>(null);
  const [step, visit] = useState(0);
  const [seen, complete] = useState(false);
  const stops: TourStep[] = [
    {
      target: entrance,
      title: "Where to enter",
      content: "Use the north doors after 9 pm.",
    },
    {
      target: bench,
      title: "Where to change",
      content: "Check the door for the Owls logo.",
    },
  ];
  return (
    <div className="stack">
      <div className="spread">
        <strong ref={entrance}>North entrance</strong>
        <strong ref={bench}>Room 4</strong>
      </div>
      <div className="actions">
        <Button ref={open} onClick={() => visit(1)}>
          Tour the rink
        </Button>
        <span role="status">{seen && "Tour complete"}</span>
      </div>
      {step > 0 && (
        <GuidedTour
          steps={stops}
          current={step}
          onStepChange={visit}
          returnFocus={open}
          onClose={(finished) => {
            if (finished) complete(true);
            visit(0);
          }}
        />
      )}
    </div>
  );
}
