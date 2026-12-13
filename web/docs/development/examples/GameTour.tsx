import { Button, IconButton, Popover, Stepper, Tooltip } from "@sharpen/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";

const games = [
  { name: "Owls at Bears", arrival: "5 pm", puck: "5:30 pm", jersey: "White" },
  { name: "Hawks at Owls", arrival: "7 pm", puck: "7:30 pm", jersey: "Dark" },
] as const;
const stops = ["Arrival", "Faceoff", "Jersey"];

export default function GameTour() {
  const [index, setIndex] = useState<0 | 1>(0);
  const [offer, setOffer] = useState(false);
  const [step, setStep] = useState(0);
  const action = useRef<HTMLButtonElement>(null);
  const game = games[index];
  const next = index ? 0 : 1;
  const Arrow = index ? ChevronLeft : ChevronRight;
  function start() {
    setOffer(false);
    setStep(1);
    action.current?.focus();
  }

  return (
    <div className="stack">
      <div className="spread">
        <strong>{game.name}</strong>
        <div className="actions">
          <Tooltip
            trigger={
              <IconButton
                label={index ? "Previous game" : "Next game"}
                onClick={() => {
                  setIndex(next);
                  setStep(0);
                  setOffer(true);
                }}
              >
                <Arrow size={18} aria-hidden />
              </IconButton>
            }
          >
            {games[next].name}
          </Tooltip>
          <Button
            ref={action}
            onClick={() => {
              if (!step) start();
              else setStep(step === stops.length ? 0 : step + 1);
            }}
          >
            {!step
              ? "Game tour"
              : step === stops.length
                ? "Finish tour"
                : "Next stop"}
          </Button>
          <Popover
            label="Game tour"
            anchor={action}
            open={offer}
            onOpenChange={setOffer}
            initialFocus={false}
          >
            <strong>Take the game tour?</strong>
            <div className="actions">
              <Button variant="quiet" onClick={() => setOffer(false)}>
                Not now
              </Button>
              <Button variant="primary" onClick={start}>
                Start
              </Button>
            </div>
          </Popover>
        </div>
      </div>
      {step > 0 && (
        <>
          <Stepper label="Game tour" steps={stops} current={step} />
          <p role="status">
            <span className="sr-only">{stops[step - 1]} </span>
            <span>{[game.arrival, game.puck, game.jersey][step - 1]}</span>
          </p>
        </>
      )}
    </div>
  );
}
